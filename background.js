const preloadedTabsByUrl = new Map();
const preloadedQueue = [];
let isPreloadRunning = false;
let preloadGroupId;
let oldestTabId;

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeUrl(url) {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.href;
}

function isGradingUrl(url) {
    const parsed = new URL(url);
    return /^\/exams\/[^/]+\/grading\/student\/\d+\/question\/[^/]+$/.test(parsed.pathname);
}

function warnUser(tabId, text) {
    chrome.tabs.sendMessage(tabId, {
        type: "WARN_USER",
        text
    });
    console.log(`Crowdmark Preloader warning: ${text}`);
}

function canTriggerNext(tabId) {
    if (!oldestTabId) {
        oldestTabId = tabId;
        return true;
    }
    return tabId === oldestTabId;
}

function waitForLoadComplete(tabId) {
    return new Promise(resolve => {
        function listener(updatedTabId, changeInfo) {
            if (updatedTabId !== tabId) {
                return;
            }
            if (changeInfo.status === "complete") {
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        }
        chrome.tabs.onUpdated.addListener(listener);
    });
}

function waitForUrlChange(tabId, previousUrl) {
    const normalizedPreviousUrl = normalizeUrl(previousUrl);
    return new Promise(resolve => {
        const timeoutId = setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            resolve("");
        }, 5000);

        function listener(updatedTabId, changeInfo, tab) {
            if (updatedTabId !== tabId) {
                return;
            }
            if (changeInfo.url) {
                const nextUrl = normalizeUrl(changeInfo.url);
                if (nextUrl !== normalizedPreviousUrl) {
                    clearTimeout(timeoutId);
                    chrome.tabs.onUpdated.removeListener(listener);
                    resolve(nextUrl);
                }
            }
            if (changeInfo.status === "complete" && tab.url) {
                const loadedUrl = normalizeUrl(tab.url);
                if (loadedUrl !== normalizedPreviousUrl) {
                    clearTimeout(timeoutId);
                    chrome.tabs.onUpdated.removeListener(listener);
                    resolve(loadedUrl);
                }
            }
        }
        chrome.tabs.onUpdated.addListener(listener);
    });
}

async function clickNextUngradedInTab(tabId, currentUrl) {
    for (let attempt = 1; attempt <= 20; attempt += 1) {
        const [{ result: clicked }] = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                const button = document.querySelector(".grading-sidebar__next-ungraded button");
                if (!button) {
                    return false;
                }
                button.click();
                return true;
            }
        });

        if (clicked) {
            console.log(`Crowdmark Preloader: simulator clicked next-ungraded on attempt ${attempt}`);
            return waitForUrlChange(tabId, currentUrl);
        }
        await wait(250);
    }

    console.log("Crowdmark Preloader: simulator never found next-ungraded button.");
    return "";
}

async function addTabToPreloadGroup(tabId) {
    if (typeof preloadGroupId === "number") {
        await chrome.tabs.group({ groupId: preloadGroupId, tabIds: [tabId] });
        return;
    }

    preloadGroupId = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(preloadGroupId, {
        title: "Crowdmark Preloader",
        color: "blue"
    });
}

async function ensurePreloadTabs(seedUrl, count, warningTabId) {
    if (isPreloadRunning) {
        console.log("Crowdmark Preloader: preload already running, skipping trigger.");
        return;
    }
    isPreloadRunning = true;
    console.log(`Crowdmark Preloader: background preload started from ${seedUrl}`);

    const simulatorTab = await chrome.tabs.create({ url: seedUrl, active: false });

    try {
        await waitForLoadComplete(simulatorTab.id);
        await wait(400);

        let cursorUrl = normalizeUrl(seedUrl);
        for (let i = 0; i < count; i += 1) {
            const nextUrl = await clickNextUngradedInTab(simulatorTab.id, cursorUrl);
            if (!nextUrl) {
                console.log("Crowdmark Preloader: no next-ungraded URL produced by simulator.");
                warnUser(warningTabId, "Failed to obtain next ungraded booklet URL.");
                break;
            }
            if (!isGradingUrl(nextUrl)) {
                warnUser(warningTabId, "Preloaded tab landed on a non-grading page.");
                break;
            }

            cursorUrl = normalizeUrl(nextUrl);

            if (!preloadedTabsByUrl.has(cursorUrl)) {
                const preloadTab = await chrome.tabs.create({ url: cursorUrl, active: false });
                await addTabToPreloadGroup(preloadTab.id);
                preloadedTabsByUrl.set(cursorUrl, preloadTab.id);
                preloadedQueue.push(cursorUrl);
                console.log(`Crowdmark Preloader: opened preload tab ${preloadTab.id} for ${cursorUrl}`);
            } else {
                console.log(`Crowdmark Preloader: preload tab already exists for ${cursorUrl}`);
            }
        }
    } finally {
        await chrome.tabs.remove(simulatorTab.id);
        isPreloadRunning = false;
    }
    console.log("Crowdmark Preloader: background preload completed.");
}

function takeNextPreloadedUrl(currentUrl) {
    while (preloadedQueue.length > 0) {
        const candidateUrl = preloadedQueue.shift();
        if (candidateUrl === currentUrl) {
            continue;
        }
        if (!preloadedTabsByUrl.has(candidateUrl)) {
            continue;
        }
        return candidateUrl;
    }
}

chrome.tabs.onRemoved.addListener(tabId => {
    for (const [url, mappedTabId] of preloadedTabsByUrl.entries()) {
        if (mappedTabId === tabId) {
            preloadedTabsByUrl.delete(url);
        }
    }
    if (preloadedTabsByUrl.size === 0) {
        preloadGroupId = undefined;
    }
    if (oldestTabId === tabId) {
        oldestTabId = undefined;
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "CAN_TRIGGER_NEXT") {
        const allowed = canTriggerNext(sender.tab.id);
        if (!allowed) {
            warnUser(sender.tab.id, "Use Next ungraded only on the oldest grading tab.");
        }
        sendResponse({ allowed });
        return;
    }

    if (message.type === "PRELOAD_NEXT_UNGRADED") {
        if (!isGradingUrl(message.url)) {
            return;
        }
        canTriggerNext(sender.tab.id);
        const normalizedUrl = normalizeUrl(message.url);
        console.log(
            `Crowdmark Preloader: preload request (${message.reason}) with queue=${preloadedQueue.length}, running=${isPreloadRunning}`
        );
        ensurePreloadTabs(normalizedUrl, message.count, sender.tab.id);
        sendResponse({ accepted: true, running: isPreloadRunning, queueLength: preloadedQueue.length });
        return;
    }

    if (message.type === "SWITCH_TO_PRELOADED_NEXT") {
        if (!canTriggerNext(sender.tab.id)) {
            warnUser(sender.tab.id, "Use Next ungraded only on the oldest grading tab.");
            sendResponse({ switched: false, blocked: true });
            return;
        }
        const normalizedCurrentUrl = normalizeUrl(message.url);
        const nextUrl = takeNextPreloadedUrl(normalizedCurrentUrl);
        if (!nextUrl) {
            console.log(
                `Crowdmark Preloader: switch miss (${message.reason}), queue=${preloadedQueue.length}, running=${isPreloadRunning}`
            );
            ensurePreloadTabs(normalizedCurrentUrl, message.refillCount, sender.tab.id);
            sendResponse({ switched: false });
            return;
        }

        const nextTabId = preloadedTabsByUrl.get(nextUrl);
        preloadedTabsByUrl.delete(nextUrl);
        oldestTabId = nextTabId;

        chrome.tabs.update(nextTabId, { active: true }).then(() => {
            const sourceTabId = sender.tab.id;
            if (sourceTabId !== nextTabId) {
                chrome.tabs.remove(sourceTabId);
            }
            chrome.tabs.ungroup([nextTabId]);
            ensurePreloadTabs(nextUrl, message.refillCount, nextTabId);
            sendResponse({ switched: true, url: nextUrl, tabId: nextTabId });
        });
        return true;
    }
});
