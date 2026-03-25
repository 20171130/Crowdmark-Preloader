# Crowdmark Preloader

On Crowdmark, you move to the next booklet with **Next ungraded booklet** or the **Enter** shortcut after each question. Grading a question often takes under a second, but loading the next booklet usually takes longer, so most of the time is spent waiting on the network.

## How it works

1. When you open the first booklet (for example `https://app.crowdmark.com/exams/tt2-v1-baf7d/grading/student/282/question/q6c`), the preloader opens **K − 1** additional tabs and loads the next ungraded booklets ahead of you.

2. When you finish booklet **N** on tab **M** and go to the next ungraded booklet, booklet **N + 1** is already loaded on tab **(M + 1) mod K**. The extension switches you to that tab automatically. The tab you left (**M**) then starts loading booklet **N + K** so the pipeline stays full.

3. Ungraded booklets are not necessarily consecutive by ID or URL. By **N + 1**, …, **N + K** we mean the booklets you get by following **Next ungraded booklet** **K** times—a chain, not a fixed array of IDs.

## Details
1. We allow manual tab navigation but we forbid the user to click "next ungraded" on other tabs except for the oldest tab