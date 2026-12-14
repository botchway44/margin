# Models: getting, switching and deleting

Margin runs one chat model at a time. This page says how to get another one, what the words on the screens mean and what Margin keeps on your disk. It is for people using the app. The design is in [plans/change-model.md](plans/change-model.md).

## Get another model

1. Open **Models** in the sidebar.
2. Press **Get another model**. A small window opens over the chat with the same choices as first run, minus the first-run extras: no summary helper offered here and no "use a file I already have".
3. Pick a model, then press **Download**. Each choice is a name and one short line. The details of a model show only after you pick it, including what else comes with it. Some models bring a drafter (faster replies) and a picture-reading file. They download together with the model and are counted in the size shown.
4. You can close the window at any time. The download goes on, and **Models** shows it: a progress bar, **Pause**, **Resume**, **Cancel**, and **Try again** if it failed. If you quit Margin, the download picks up where it stopped the next time you open it.

**The model you are using keeps working the whole time.** A download from Models never changes which model runs. When it finishes, the new model appears in the list as installed, not in use. The window that was open says "is ready" and offers **Use this model** and **Not now**.

Margin checks every file against its published checksum before it counts the model as installed. A file that fails the check is not used.

Margin will not start a download while a model change is in progress, and it will not change models while any download is running. It says so in a sentence. It also checks there is room on your disk first, and it never replaces a file that is running or about to run.

## What "Tight" means

Margin compares a model's size with your Mac's memory.

- **Fits this Mac**: comfortable.
- **Tight: replies may be slow**: it will run, but it uses most of your memory, so replies can be slow and other apps may feel it. It is still yours to download.
How Margin decides, the same way when it lists a model, when it downloads it and when you switch to it: the model's own size must be at most 55% of your Mac's memory to fit comfortably; it is Tight when the size plus a 2 GB allowance is at most 70%. The 2 GB allowance already stands for the drafter, the picture-reading file and the memory a chat uses, so those files are not added to the size a second time. For example, the 35B Qwen model is Tight, still downloadable and still switchable, on a 48 GB Mac.

- **Too big**: it would not run properly on this Mac. Margin does not offer it.

## Use another model

Open the model in **Models** and choose **Use this model**. Margin asks once, then restarts the model. Your chats stay.

## The summary model

The summary model is one small helper that writes short summaries. **Models** shows "Summary model: Not set up". Open it and press **Get it** to download it. It is one model for the whole app, and downloading it does not change your chat model.

## Delete a model

Open the model in **Models** and choose **Delete**. Margin will not delete the model in use, the one about to be used, or one in a pending switch. Deleting removes the model's files, including its drafter and picture-reading file, only if no other model uses them.

## What stays on your disk

- The models folder holds the `.gguf` files you downloaded. Half-finished downloads end in `.part` and are removed if you cancel and choose to delete.
- A canceled download keeps nothing you did not ask it to keep.
- `models.json` is the list of what is installed. `server.env` says which model runs. Downloading from Models never changes which model runs. The one thing it may write to `server.env`: if you never chose a model and Margin found the one it runs by itself, it notes that model by name first, so the new file cannot take its place at the next start. (If that model is not in Margin's models folder, Margin says so and does not download.)
- Margin never uploads a model or its files.
