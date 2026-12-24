import Utils from "./utils/utils.js";

export default class ImageCacheHandler {

    static async init() {
        if (Utils.app.platform == "iOS") {
            console.warn("Service worker is not supported on iOS, using app://cachenew scheme for image caching instead.");
            return;
        }
        const configure = (worker) => {
            for (const url of [Utils.servURL + "dl/", Utils.servURL + "api/", "google.com"]) {
                worker.postMessage({ action: "excludeResource", url, includes: true });
            }
            Utils.postMessageSW = worker.postMessage.bind(worker);
        };
        // a new worker starts without the exclusions, so send them again when it takes over
        navigator.serviceWorker.addEventListener("controllerchange", () => configure(navigator.serviceWorker.controller));
        try {
            await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        } catch (error) {
            console.error(`Registration failed with ${error}`);
        }
        navigator.serviceWorker.ready.then((registration) => configure(registration.active));
    }

    static getCacheForImageUrl(url, renew = false) {
        if (!url) return "/resources/icon.ico";

        let origin = "app://cachenew"

        if (Utils.app.platform == "iOS") return origin + "/get?url=" + encodeURIComponent(url) + (renew ? "&renew=true" : "")
        else {
            if (renew) {
                navigator.serviceWorker.controller.postMessage({
                    action: "removeCache",
                    key: url
                })
            }
            return url
        }
    }
}