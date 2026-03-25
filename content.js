const PRELOAD_COUNT = 3;
let bypassNextUngradedClick = false;

console.log("Crowdmark Preloader: content script loaded.");

function isGradingPath() {
    return /^\/exams\/[^/]+\/grading\/student\/\d+\/question\/[^/]+$/.test(
        window.location.pathname
    );
}

function triggerPreload(reason) {
    if (!isGradingPath()) {
        return;
    }
    console.log(`Crowdmark Preloader: trigger preload (${reason}) at ${window.location.pathname}`);
    chrome.runtime.sendMessage({
        type: "PRELOAD_NEXT_UNGRADED",
        url: window.location.href,
        count: PRELOAD_COUNT,
        reason
    }, response => {
        if (!response) {
            console.log("Crowdmark Preloader: preload request had no background response.");
            return;
        }
        console.log(
            `Crowdmark Preloader: preload accepted=${response.accepted} queue=${response.queueLength} running=${response.running}`
        );
    });
}

function getNextUngradedButton() {
    return document.querySelector(".grading-sidebar__next-ungraded button");
}

function sendMessage(message) {
    return new Promise(resolve => {
        chrome.runtime.sendMessage(message, response => {
            resolve(response);
        });
    });
}

function clickNextUngradedNormally() {
    const button = getNextUngradedButton();
    if (!button) {
        return;
    }
    bypassNextUngradedClick = true;
    button.click();
    setTimeout(() => {
        bypassNextUngradedClick = false;
    }, 0);
}

async function attemptSwitchToPreloaded(reason) {
    const response = await sendMessage({
        type: "SWITCH_TO_PRELOADED_NEXT",
        url: window.location.href,
        reason,
        refillCount: 1
    });
    const switched = response && response.switched;
    console.log(`Crowdmark Preloader: switch request (${reason}) => ${switched}`);
    return switched;
}

async function canTriggerNext(reason) {
    const response = await sendMessage({
        type: "CAN_TRIGGER_NEXT",
        reason
    });
    const allowed = response && response.allowed;
    console.log(`Crowdmark Preloader: can-trigger-next (${reason}) => ${allowed}`);
    return allowed;
}

setTimeout(() => {
    triggerPreload("initial-load");
}, 2000);

document.addEventListener("click", async event => {
    const target = event.target;
    if (!(target instanceof Element)) {
        return;
    }

    const button = target.closest(".grading-sidebar__next-ungraded button");
    if (button) {
        if (bypassNextUngradedClick) {
            return;
        }
        console.log("Crowdmark Preloader: next ungraded button click detected.");
        event.preventDefault();
        event.stopImmediatePropagation();
        const allowed = await canTriggerNext("next-ungraded-click");
        if (!allowed) {
            return;
        }
        const switched = await attemptSwitchToPreloaded("next-ungraded-click");
        if (!switched) {
            clickNextUngradedNormally();
            setTimeout(() => {
                triggerPreload("next-ungraded-click-fallback");
            }, 1200);
        }
    }
}, true);

document.addEventListener("keydown", async event => {
    if (event.key !== "Enter") {
        return;
    }
    if (event.target instanceof HTMLElement) {
        if (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA") {
            return;
        }
        if (event.target.isContentEditable) {
            return;
        }
    }
    if (!getNextUngradedButton()) {
        return;
    }
    console.log("Crowdmark Preloader: Enter key detected.");
    event.preventDefault();
    const allowed = await canTriggerNext("enter-shortcut");
    if (!allowed) {
        return;
    }
    const switched = await attemptSwitchToPreloaded("enter-shortcut");
    if (!switched) {
        clickNextUngradedNormally();
        setTimeout(() => {
            triggerPreload("enter-shortcut-fallback");
        }, 1200);
    }
}, true);

chrome.runtime.onMessage.addListener(message => {
    if (message.type !== "WARN_USER") {
        return;
    }
    alert(`Crowdmark Preloader: ${message.text}`);
});