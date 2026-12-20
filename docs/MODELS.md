# Models: getting, switching and deleting

Margin runs one chat model at a time. Design: [plans/change-model.md](plans/change-model.md).

## Get another model

1. Open **Models** in the sidebar and press **Get another model**. The window offers the same choices as first run, minus the summary helper and "use a file I already have".
2. Pick a model, then **Download**. Each choice is a name and one short line; details, including what comes with it (a drafter for faster replies, a picture-reading file; all counted in the size shown), appear only after you pick.
3. You can close the window; the download goes on and **Models** shows it (**Pause**, **Resume**, **Cancel**, **Try again**). If you quit Margin it resumes next time.

**The model you are using keeps working.** A download never changes which model runs. When done, the new model shows as installed, not in use, with **Use this model** and **Not now**.

Margin checks every file against its published checksum before counting the model as installed; a failing file is not used. It will not start a download during a model change, nor change models while a download runs. It checks disk room first and never replaces a file that is running or about to run.

## What "Tight" means

- **Fits this Mac**: the model's size is at most 55% of memory.
- **Tight: replies may be slow**: size plus a 2 GB allowance is at most 70%. It runs but uses most of your memory. Still downloadable and switchable (the 35B Qwen model is Tight on a 48 GB Mac).
- **Too big**: not offered.

The same rule applies when listing, downloading and switching. The 2 GB already stands for the drafter, the picture-reading file and the chat's memory, so those are not added again.

## Use another model

Open the model in **Models** and choose **Use this model**. Margin asks once, then restarts the model. Your chats stay.

## The summary model

One small helper writes short summaries. **Models** shows "Summary model: Not set up"; press **Get it**. It is one model for the whole app, and downloading it does not change your chat model.

## Delete a model

Open the model and choose **Delete**. Margin will not delete the model in use, the one about to be used, or one in a pending switch. Deleting removes its files, including drafter and picture-reading file, only if no other model uses them.

## What stays on your disk

- The models folder holds the `.gguf` files you downloaded. Half-finished downloads end in `.part` and are removed if you cancel and choose to delete.
- `models.json` lists what is installed; `server.env` says which model runs. Downloading never changes which model runs. The one thing it may write to `server.env`: if you never chose a model and Margin found the one it runs by itself, it notes that model by name first, so the new file cannot take its place at the next start. (If that model is not in Margin's models folder, Margin says so and does not download.)
- Margin never uploads a model or its files.
