import Song from "../music/song.js";
import TaskHandler from "../taskHandler.js";
import Utils from "../utils/utils.js";
import PlatformHandler from "./platformHandler.js";

export default class Player {

    /**
     * @type {HTMLAudioElement}
     */
    audioElement = null;

    #eventEl = document.createElement("event");
    isLocalMusic = false;
    volume = 100;
    isMuted = false;
    currentUrl = "";
    currentSongUrl = "";
    currentPlatform = null;
    currentWtId = "";
    /**
     * @type {Song}
     */
    currentSong = null;
    needPlay = true;
    currentTime = -1;
    duration = -1;
    state = null;
    currentIntervalTestIframe = -1;
    songLoading = true;
    #keepAlive = null;
    metadataLoaded = false;
    #playRequests = 0;

    constructor() {
        if ("audioSession" in navigator) {
            // Set the audio session type for media playback
            navigator.audioSession.type = "playback";
            console.log("Audio session type set to 'playback'");
        }

        window.addEventListener("message", (e) => {
            //console.log(e)
            if (e.data.id == this.currentWtId && e.data.message == "jseventcb") {
                if (e.data.cb == "play") {
                    this.state = true
                }
                if (e.data.cb == "pause") {
                    this.state = false
                }
                this.#eventEl.dispatchEvent(new CustomEvent(e.data.cb));
                if (e.data.cb == "loadedmetadata") {
                    this.metadataLoaded = true
                    this.changeVolume(this.volume)
                    if (this.needPlay) this.play()
                    else this.pause()
                }
            }
            if (e.data.id == this.currentWtId && e.data.message == "jseventcbdata") {
                if (e.data.cb == "timeupdate") {
                    this.checkCropSong(e.data.data)
                    this.currentTime = e.data.data
                }
                if (e.data.cb == "loadedmetadata") {
                    this.metadataLoaded = true
                    this.duration = e.data.data
                    this.changeVolume(this.volume)
                    if (this.needPlay) this.play()
                    else this.pause()
                }
                this.#eventEl.dispatchEvent(new CustomEvent(e.data.cb, { detail: e.data.data }));
            }
        })
    }

    objurl = "";

    /**
     * 
     * @param {Song} song 
     */
    async playSong(song, play = true) {
        this.needPlay = play
        // iOS: keep the SDK's priming blip of a restored song muted until the music is really started (see play())
        if (Utils.app.platform == "iOS") Utils.app.remoteClient.setRestoreMute?.(!play)
        this.metadataLoaded = false
        this.duration = -1
        this.currentTime = -1
        this.currentWtId = ""
        this.state = null
        this.songLoading = true;
        if (this.currentIntervalTestIframe != -1) {
            clearInterval(this.currentIntervalTestIframe)
            this.currentIntervalTestIframe = -1
        }
        if (this.objurl != "") URL.revokeObjectURL(this.objurl)
        if (this.audioElement != null) {
            this.audioElement.pause()
            this.audioElement = null;
        }
        try {
            if (this.currentPlatform != null && (await PlatformHandler.getPlatformSettings(this.currentPlatform)).NeedDisconnectBeforeChangeSong) {
                await this.disconnect()
            }
            TaskHandler.stopWebTaskManually(this.currentUrl, true)
        } catch (e) { }
        this.currentSongUrl = ""
        console.log("begin to play song " + song.url)
        this.currentSong = song;
        if (song.imgUrl == "localImg") {
            this.isLocalMusic = true;
            this.audioElement = new Audio()
            if (play) this.audioElement.autoplay = true
            this.audioElement.onplay = () => {
                this.state = true
                this.#eventEl.dispatchEvent(new CustomEvent("play"));
                if (document.visibilityState == "hidden")
                    this.#eventEl.dispatchEvent(new CustomEvent("timeupdate"));
            }
            this.audioElement.onpause = () => {
                this.state = false
                this.#eventEl.dispatchEvent(new CustomEvent("pause"));
                if (document.visibilityState == "hidden")
                    this.#eventEl.dispatchEvent(new CustomEvent("timeupdate"));
            }
            this.audioElement.ontimeupdate = () => {
                this.currentTime = this.audioElement.currentTime * 1000
                if (document.visibilityState == "visible") {
                    this.#eventEl.dispatchEvent(new CustomEvent("timeupdate"));
                }
                this.checkCropSong(this.audioElement.currentTime)
            }
            this.audioElement.onloadedmetadata = () => {
                this.metadataLoaded = true
                this.duration = this.audioElement.duration * 1000
                this.#eventEl.dispatchEvent(new CustomEvent("loadedmetadata"));
                this.audioElement.volume = this.volume / 100;
                setTimeout(() => {
                    if (play) this.play()
                    else this.pause()
                }, 100)
                if (document.visibilityState == "hidden")
                    this.#eventEl.dispatchEvent(new CustomEvent("timeupdate"));
                this.songLoading = false;
            }
            this.audioElement.onvolumechange = () => {
                this.#eventEl.dispatchEvent(new CustomEvent("volumechange"));
            }
            this.audioElement.onended = () => {
                this.#eventEl.dispatchEvent(new CustomEvent("ended"));
                if (document.visibilityState == "hidden")
                    this.#eventEl.dispatchEvent(new CustomEvent("timeupdate"));
            }
            if (Utils.app.platform == "Android") {
                var data = await (await fetch(song.url)).blob()
                let url = URL.createObjectURL(data)
                this.audioElement.src = url
                this.objurl = url
            }
            else {
                this.audioElement.src = song.url
            }
            this.currentUrl = song.url
            this.currentPlatform = null
        }
        else {
            this.isLocalMusic = false;
            var platform = await PlatformHandler.getPlatformBySongUrl(song.url)
            this.currentPlatform = platform
            console.log("Platform: " + platform)
            await Utils.app.remoteClient.registerOverrideResponse(JSON.stringify(await PlatformHandler.getPlatformOverrideResponses(platform)))
            for (let bypass of await PlatformHandler.getPlatformBlockRequests(platform)) {
                let url = bypass.url
                let includes = bypass.includes
                Utils.app.remoteClient.addBadUrl(url, includes)
            }
            if (Utils.app.remoteClient.addInterceptAllWebRequest) {
                for (let bypass of await PlatformHandler.getPlatformInterceptRequests(platform)) {
                    let url = bypass.url
                    let includes = bypass.includes
                    Utils.app.remoteClient.addInterceptAllWebRequest(url, includes)
                    console.log("Intercepting requests: " + url + " | includes: " + includes)
                }
            }
            if ((await PlatformHandler.getPlatformSettings(platform)).RequireUserLoggedOnPlatform &&
                (await PlatformHandler.getPlatformSettings(platform)).Token == "") {
                console.log("Platform need refresh token")
                await PlatformHandler.refreshTokenForPlatform(platform)
                console.log("Platform token refreshed")
            }
            let url = song.url
            if ((await PlatformHandler.getPlatformSettings(platform)).UseListenUrl) {
                let baseSongUrl = await PlatformHandler.getPlatformUrl(platform, "BaseSongUrl")
                let urlsplit = baseSongUrl.split("%id%")
                let url2split = (await PlatformHandler.getPlatformUrl(platform, "ListenUrl")).split("%token%").join((await PlatformHandler.getPlatformSettings(platform)).Token)
                    .split("%id%")
                for (let spl in urlsplit) {
                    if (spl == urlsplit.length - 1 && urlsplit[spl] == "") url += url2split[spl]
                    else url = url.replace(urlsplit[spl], url2split[spl])
                }
                if ((await PlatformHandler.getPlatformSettings(platform)).AddParamsInSongUrl) {
                    if (!url.includes("?")) url += "?uwu=1"
                    if (play) url += "&autoplay=1"
                    url += "&volume=" + ((await PlatformHandler.getPlatformSettings(platform)).SmallVolumeInSongUrl ? this.volume / 100 : this.volume)
                }
                if (Utils.app.platform == "iOS") {
                    if (!url.includes("?")) url += "?playsinline=1"
                    else url += "&playsinline=1"
                }
            }
            await TaskHandler.waitConnected()
            var wtId = TaskHandler.addTask(url, await (await fetch(await PlatformHandler.getPlatformUrl(platform, "ListenScript"))).text(), "playSong", true, true, (data, wi) => {
                clearInterval(this.currentIntervalTestIframe)
                this.songLoading = false;
            }, (await PlatformHandler.getPlatformSettings(platform)).NeedDisplayNoneWhenPlaying.includes(Utils.app.platform),
                Utils.app.platform == "iOS" ? await PlatformHandler.getPlatformControl(platform, "Play") : "")
            this.currentWtId = wtId
            this.currentUrl = url
        }
        this.currentSongUrl = song.url
        this.#eventEl.dispatchEvent(new CustomEvent("songchange"));
        console.log("audio element created")
        if (Utils.app.remoteClient.getIframeStatus) {
            if (!this.isLocalMusic) {
                this.currentIntervalTestIframe = setInterval(async () => {
                    if (Utils.app.remoteClient.getIframeStatus(this.currentUrl) == 2 /*failed*/) {
                        console.warn("Iframe failed, reloading...")
                        clearInterval(this.currentIntervalTestIframe)
                        await TaskHandler.waitConnected()
                        this.playSong(this.currentSong, this.needPlay)
                    }
                }, 1000)
            }
        }
        else {
            console.warn("getIframeStatus not supported")
        }
    }

    /**
     * 
     * @param {*} event 
     * @param {(this: HTMLElement, ev: any)} callback 
     * @param {boolean | AddEventListenerOptions | undefined} options 
     */
    addEventListener(event, callback, options = undefined) {
        this.#eventEl.addEventListener(event, callback, options)
    }

    onPlay(callback) {
        this.#eventEl.addEventListener("play", callback)
    }

    onPause(callback) {
        this.#eventEl.addEventListener("pause", callback)
    }

    onTimeUpdate(callback) {
        this.#eventEl.addEventListener("timeupdate", callback)
    }

    onVolumeChange(callback) {
        this.#eventEl.addEventListener("volumechange", callback)
    }

    onLoadedMetadata(callback) {
        this.#eventEl.addEventListener("loadedmetadata", callback)
    }

    onEnded(callback) {
        this.#eventEl.addEventListener("ended", callback)
    }

    onShuffleChange(callback) {
        this.#eventEl.addEventListener("shufflechange", callback)
    }

    onRepeatChange(callback) {
        this.#eventEl.addEventListener("repeatchange", callback)
    }

    onSongChange(callback) {
        this.#eventEl.addEventListener("songchange", callback)
    }

    onMuted(callback) {
        this.#eventEl.addEventListener("muted", callback)
    }

    onNeedTokenChange(callback) {
        this.#eventEl.addEventListener("needtokenchange", callback)
    }

    onNotConnected(callback) {
        this.#eventEl.addEventListener("notconnected", callback)
    }

    onSkipAds(callback) {
        this.#eventEl.addEventListener("skipads", callback)
    }

    onNeedRefresh(callback) {
        this.#eventEl.addEventListener("needrefresh", callback)
    }

    onIncompatible(callback) {
        this.#eventEl.addEventListener("incompatible", callback)
    }

    async play() {
        this.#playRequests++
        if (this.isLocalMusic) {
            this.audioElement.play()
        }
        else {
            if (Utils.app.platform == "iOS") Utils.app.remoteClient.setRestoreMute?.(false)
            // iOS, page hidden: a postMessage into the platform iframe carries no user gesture, so WebKit denies the
            // audible play(). Let native run the play script inside that frame, where a gesture is forced.
            if (Utils.app.platform == "iOS" && document.visibilityState != "visible" && Utils.app.remoteClient.playMediaFrame) {
                if (await Utils.app.remoteClient.playMediaFrame(this.currentWtId) == "ok") return
            }
            TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "Play"))
        }
    }

    async pause() {
        if (this.isLocalMusic) {
            this.audioElement.pause()
        }
        else {
            TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "Pause"))
        }
    }

    async next() {
        console.log("next song")
        let song = await Utils.queueManager.nextSong()
        if (song) this.playSong(song)
        else {
            Utils.queueManager.changeQueue(Utils.queueManager.currentObject, "", false)
        }
    }

    async previous(force = false) {
        console.log("previous song")
        if (!this.songLoading && this.currentTime != -1 && await Utils.player.getCurrentTime() > 5000 && !force) {
            Utils.player.seek(0)
        }
        else {
            let song = await Utils.queueManager.previousSong(force)
            this.playSong(song)
        }
    }

    /** The output device is gone (Bluetooth, headphones): stay paused. */
    async pauseAfterRouteLoss() {
        if (!this.currentSong) return "nothing loaded"
        this.needPlay = false
        const requests = this.#playRequests
        // WebKit only paused the media element: the platform player may still believe it is playing and restart it
        // a moment later, so send a few real pauses, unless a play is asked meanwhile
        for (const delay of [0, 1500, 1500]) {
            await new Promise(r => setTimeout(r, delay))
            if (this.#playRequests != requests) return "play requested meanwhile"
            await this.pause()
        }
        return "paused"
    }

    /** Resume the silent keep-alive audio (WebKit pauses it on call / route-change interruptions). */
    async ensureKeepAlive() {
        const d = this.#keepAlive;
        // paused=false is not enough: right after a background launch play() can be accepted while nothing loads
        if (!d || (!d.paused && d.readyState >= 3)) return;
        try {
            await Promise.race([d.play(), new Promise(r => setTimeout(r, 6000))]);
        } catch (error) {
            console.error("Keep-alive play() failed:", error.name, error.message);
        }
    }

    async startBackgroundKeepAlive() {
        let dummyPlayer = new Audio();
        dummyPlayer.loop = true;
        // https://github.com/anars/blank-audio/blob/master/1-hour-of-silence.mp3
        dummyPlayer.src = "/resources/1-hour-of-silence.mp3";
        this.#keepAlive = dummyPlayer;

        // Called by native once the audio session is back
        window.listeners.keepAlive = () => this.ensureKeepAlive();
        // Called by native when the output device disconnects
        window.listeners.routeLost = () => this.pauseAfterRouteLoss();

        // Tell native whether the page is producing audio, so it doesn't restart its own loop on top of it
        let lastReported = null;
        const webAudioActive = () => (!dummyPlayer.paused && dummyPlayer.readyState >= 3) || this.state === true;
        const reportAudio = () => {
            const active = webAudioActive();
            if (active !== lastReported) {
                lastReported = active;
                Utils.app.remoteClient.setWebAudioPlaying?.(active);
            }
        };
        window.__webAudioActive = webAudioActive;
        this.#eventEl.addEventListener("play", reportAudio);
        this.#eventEl.addEventListener("pause", reportAudio);
        for (const ev of ["playing", "pause", "waiting", "stalled", "error", "emptied"]) {
            dummyPlayer.addEventListener(ev, reportAudio);
        }
        // WebKit pauses this element on interruptions: bring it back, otherwise the web process gets suspended
        dummyPlayer.addEventListener("pause", () => {
            setTimeout(() => this.ensureKeepAlive(), 500);
        });
        document.addEventListener("visibilitychange", () => { this.ensureKeepAlive(); });

        try {
            await dummyPlayer.play();
            console.log("Background keep-alive started");
        } catch (error) {
            console.error("Failed to start background keep-alive first time:", error);
        }
        this.#eventEl.addEventListener("play", async () => {
            if (dummyPlayer.paused) this.ensureKeepAlive();
            navigator.mediaSession.setActionHandler('seekto', (e) => { if (e.seekTime) Utils.player.seek(e.seekTime * 1000) });
        });
    }

    changeShuffle(activate) {
        console.log("changing shuffle")
        Utils.queueManager.shuffle = activate
        if (Utils.queueManager.allSongs.length > 1) {
            if (Utils.queueManager.shuffle) {
                Utils.queueManager.allSongs = Utils.queueManager.shuffleArray(Utils.queueManager.allSongs)
            }
            else {
                for (let i = 0; i < Utils.queueManager.allSongsIds.length; i++) {
                    let id = Utils.queueManager.allSongsIds[i].song
                    let id2 = Utils.queueManager.allSongsIds[i].obj.split("_")[1]
                    for (let y = 0; y < Utils.queueManager.allSongs.length; y++) {
                        if (Utils.queueManager.allSongs[y].song.id == id && Utils.queueManager.allSongs[y].obj.id == id2) {
                            let temp = Utils.queueManager.allSongs[i]
                            Utils.queueManager.allSongs[i] = Utils.queueManager.allSongs[y]
                            Utils.queueManager.allSongs[y] = temp
                        }
                    }
                }
            }
            for (let y = 0; y < Utils.queueManager.allSongs.length; y++) {
                if (Utils.queueManager.allSongs[y].song.id == Utils.queueManager.currentSong.id
                    && Utils.queueManager.allSongsIds[y].obj == Utils.queueManager.currentObject.id) {
                    Utils.queueManager.currentIndex = y;
                }
            }
        }
        this.#eventEl.dispatchEvent(new CustomEvent("shufflechange"));
    }

    changeRepeat(repeat) {
        console.log("changing repeat")
        Utils.queueManager.repeat = repeat
        this.#eventEl.dispatchEvent(new CustomEvent("repeatchange"));
    }

    async changeVolume(volume) {
        if (!isNaN(volume)) {
            this.volume = volume;
            if (this.isLocalMusic) {
                this.audioElement.volume = volume / 100
            }
            else {
                TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "SetVolume", volume))
            }
        }
    }

    anVol = 0;

    async setMute(mute) {
        this.isMuted = mute
        if (Utils.queueManager.currentSong != null) {
            if (this.isLocalMusic) {
                this.audioElement.muted = mute
            } else {
                let platform = await PlatformHandler.getPlatformBySongUrl(this.currentSongUrl)
                if ((await PlatformHandler.getPlatformSettings(platform)).NoMute) {
                    if (this.isMuted) {
                        this.anVol = await Utils.player.getVolume()
                        this.changeVolume(0)
                    }
                    else {
                        this.changeVolume(this.anVol)
                    }
                }
                else {
                    TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "SetMute", mute))
                }
            }
        }
        this.#eventEl.dispatchEvent(new CustomEvent("muted"));
    }

    async getCurrentTime() {
        if (this.currentTime != -1) return this.currentTime
        if (this.isLocalMusic) {
            return this.audioElement.currentTime * 1000
        }
        else {
            let result = await TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "CurrentTime"))
            return result
        }
    }

    async checkCropSong(time) {
        if (this.isLocalMusic) {
            if (time * 1000 < Utils.queueManager.currentSong.cropStart) {
                this.seek(Utils.queueManager.currentSong.cropStart)
            }
            if (Utils.queueManager.currentSong.cropEnd != -1 && time * 1000 > Utils.queueManager.currentSong.cropEnd) {
                this.seek(await this.getDuration())
            }
        }
        else {
            if (time) {
                if (time < Utils.queueManager.currentSong.cropStart) {
                    this.seek(Utils.queueManager.currentSong.cropStart)
                }
                if (Utils.queueManager.currentSong.cropEnd != -1 && time > Utils.queueManager.currentSong.cropEnd) {
                    this.#eventEl.dispatchEvent(new CustomEvent("ended"));
                }
            }
        }
    }

    async seek(ms) {
        if (this.isLocalMusic) {
            this.audioElement.currentTime = ms / 1000
        }
        else {
            await TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "Seek", ms))
        }
    }

    async getVolume() {
        if (this.isLocalMusic) {
            return this.audioElement.volume * 100
        }
        else {
            let result = parseFloat(await TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "GetVolume")))
            if (!isNaN(result)) return parseFloat(result) * 100;
            else return this.volume
        }
    }

    async getDuration() {
        if (this.duration != -1) return this.duration
        if (this.isLocalMusic) {
            return this.audioElement.duration * 1000
        }
        else {
            let result = await TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "Duration"))
            return result ? result : -1
        }
    }

    async getState() {
        if (this.state != null) return this.state
        if (this.isLocalMusic) {
            return !this.audioElement.paused
        }
        else {
            let result = await TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "GetState"))
            return result
        }
    }

    async disconnect() {
        console.log("disconnecting...")
        if (this.isLocalMusic) {
            return true
        }
        else {
            if (this.currentPlatform != null && (await PlatformHandler.getPlatformSettings(this.currentPlatform)).NeedDisconnectBeforeChangeSong) {
                let result = await TaskHandler.executeJs(this.currentUrl, await PlatformHandler.getPlatformControl(this.currentPlatform, "Disconnect"))
                console.log("disconnect result: " + result)
                return result
            }
            else return true
        }
    }

    needTokenChange() {
        this.#eventEl.dispatchEvent(new CustomEvent("needtokenchange"));
    }
}