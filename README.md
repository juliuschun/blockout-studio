# Blockout Studio

[한국어](README.ko.md)

**Block out a film scene in 3D by talking, clicking and dragging, before you spend anything on AI video.**

Blockout Studio is a local previsualization tool. You stage actors, props, cameras and timing in the browser with simple 3D figures, and Claude Code or Codex edits the scene with you. When it looks right, you export clips, first and last frames, depth and ID passes, and English prompts to use as reference material for a video model.

![A basketball scene in Blockout Studio, with the camera row under the timeline](docs/scene.jpg)

- **Talk to a spot or a stretch of time.** Click an object, or drag across the timeline, and say what should change. Only that moment is sent to the AI.
- **Direct the camera with pictures.** Pick size, angle and movement from small renders of your own scene, or drag the view. Dragging is only a trial until you press Save.
- **See and undo every edit.** History shows who changed what, with before and after pictures, and restores one shot or the whole film.
- **Cut a longer piece.** Scenes, sequences, an edit timeline with B-roll, sound, dialogue and acting notes.
- **Watch the AI video on the same timeline.** Switch between the blockout and the finished video (press B) in a scene or in the full edit, bring in videos you made elsewhere, and export the mix.
- **Turn it into AI video without leaving.** Pick a stretch, see the price in credits, make it with Kling through your own Higgsfield account, compare it with the blockout side by side, then change the prompt and redo. The camera's lens, field of view, distance and movement go into the prompt for you.
- **Physics, motion capture and athletes.** Collisions, blasts, 30 motion clips, and figures that can dribble, pass and shoot.
- **Your scenes are data, not code.** Scenes are JSON files. The AI proposes changes to values, the server checks them, and no AI-written code is run to change a scene.

The interface is available in English and Korean.

## Install

You need a Mac. The studio is built and used on macOS. The server and the page also run on Linux, but the Mac app, key storage and sign-in buttons are for macOS only.

| | Needed for | How to get it |
|---|---|---|
| Python 3.9 or newer | Everything | `xcode-select --install` |
| A current browser with WebGL 2 | Everything | Chrome or Safari |
| FFmpeg | Exporting MP4, importing sound and video | `brew install ffmpeg` |
| [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://learn.chatgpt.com/docs/codex/cli), signed in | Editing with AI | See step 3 |
| [Higgsfield CLI](https://www.npmjs.com/package/@higgsfield/cli), signed in, optional | Making AI video inside the studio | `npm install -g @higgsfield/cli`, then `higgsfield auth login` |

The studio itself needs no `npm install`, no `pip install` and no build step.

**1. Download it**

```bash
git clone https://github.com/juliuschun/blockout-studio.git
cd blockout-studio
```

**2. Check what is missing**

```bash
./setup
```

This only checks and runs the self-test. It prints the command to run for anything that is missing.

**3. Connect an AI (optional)**

You can stage, shoot, cut and export without one. For AI edits, one of the two is enough, and it uses your own account.

```bash
# Claude Code
curl -fsSL https://claude.ai/install.sh | bash
claude auth login

# or Codex
curl -fsSL https://chatgpt.com/codex/install.sh | sh
codex login
```

You can also do this inside the studio with **AI connection** at the bottom left. The buttons run the same official installers and sign-in commands, and sign-in finishes on the official page in your browser. The studio never receives or stores your password or token.

**4. Start it**

```bash
./studio
```

On a Mac you can double-click `Start.command` instead. The studio opens at <http://127.0.0.1:8771>. It listens on your own computer only. Press `Ctrl+C` to stop it. To use another port, run `./studio --port 8780`.

Two films are included: **노을 코트 (Sunset Court)**, a 39-second basketball game with sound, and a short sample. Click the film name at the top left to switch films or start a new one. The button at the bottom left switches the language.

### Optional extras

- **A Mac app with its own window.** `app/build.sh` builds it into `~/Applications`. It needs Apple's command line tools (`xcode-select --install`). The app is named 블록아웃 스튜디오 and its menu bar is still in Korean.
- **Offline dictation.** `./setup --voice` installs whisper.cpp with Homebrew and downloads a model of about 570 MB.
- **Dictation through OpenAI.** Add an API key in **AI connection**. It is kept in the macOS Keychain, and only the recording is sent.

### Update

```bash
git pull
```

A running studio reloads itself. Your own films are separate folders under `films/`. If you edited one of the two included films, commit or copy it before pulling.

## Use it

| To do this | Do this |
|---|---|
| Change the framing | Drag the view, scroll for distance, `Shift`+drag to move the center. Keep it with **Save** (`Enter`) or drop it with `Esc` |
| Make the camera move | **Camera** tab, or move the playhead and press `K` to add a framing |
| Read the camera work | The row under the timeline opens up for the selected shot. `C` folds the whole row, `M` shows the path from above |
| Tell the AI about a thing or a place | Click it in the view, type or speak, press `Enter` |
| Tell the AI about a stretch of time | Drag across the shots in the timeline, then type |
| Move an object | `F` for free view, click the object, drag it |
| Reorder scenes | **Overview** (`1`) |
| Cut, trim, add B-roll and sound | **Edit** (`3`) |
| See or undo edits | **History** (`H`), or `⌘Z` |
| Get files for a video model | **Export** at the top right |

`Space` plays, `←` `→` step one frame, `[` `]` jump between shots, and `?` shows help.

![History with before and after pictures of one shot](docs/history.jpg)

![The edit timeline](docs/edit.jpg)

### From Claude Code or Codex

Open `claude` or `codex` in this folder and trust the folder when asked. It connects to the studio and sees what you clicked, the range you selected and your notes. Then ask for things like "make this more hesitant", "handle the open notes" or "turn scene 2 into night". Changes appear in the open page and can be undone there.

## Privacy

- The server accepts connections from your own computer only.
- When you send something to the AI, your words, the values for that moment and one picture go to Claude or Codex under your own account. If the AI asks for more, the whole scene is sent.
- Films, imported media, notes and exports stay in this folder. `.gitignore` leaves imported media, reference images, notes and exports out of git, so git alone is not a full backup of your work.

## Where things are

| Path | What it holds |
|---|---|
| `films/<film>/` | One film: scenes, shots and the edit, as JSON |
| `library/` | Shared people, props, sets, motions and camera moves |
| `exports/` | Finished videos and shot packs |
| `web/` | The page. Plain ES modules, `web/engine/` draws the scene |
| `server/` | The local server, checks, AI calls and export. Python standard library only |
| `server/ai-guide.md` | What the AI is told about scenes |
| `app/` | The Mac app |

Edits to `web/` reload the page and edits to `server/` restart the server. Code comments are in Korean, and a file-by-file table is in [README.ko.md](README.ko.md#고쳐-쓰기).

```bash
python3 -m unittest discover tests
node tests/commands.mjs   # only the tests need Node
node tests/lang.mjs       # finds text without an English version
```

To choose a model, set `STUDIO_CLAUDE_MODEL` or `STUDIO_CODEX_MODEL` before starting.

## Limits

- Figures are deliberately plain: one color, no face, fingers or clothes, so a video model takes the staging from them and not the look. **Overview > Figures > Detailed** shows uniforms and hair. The output is reference material for a video model, not a finished render.
- The AI Video screen (press G) sends a shot to Kling through the Higgsfield CLI, which you install and sign in to yourself. It always shows the price first and submits only when you press the button. For other video models, export the files and upload them yourself.
- External 3D models can be used as GLB props and vehicles, not as rigged characters.
- There are no dissolves or other transition effects yet.
- If you plan to distribute a product built on this, check the [Claude Code terms](https://code.claude.com/docs/en/legal-and-compliance) first.

## Credits

- [Three.js](https://threejs.org) 0.188 (MIT) and [Rapier](https://rapier.rs) 0.21 (Apache-2.0). Their licenses are in `web/vendor/`.
- Motion data from the [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu), created with funding from NSF EIA-0196217.
- The striped figures shown with **Figures: Detailed** follow the look of Previz Dashboard. None of its 3D engine or interface code is used.

This project is released under the [MIT License](LICENSE). Third-party parts keep their own licenses, listed above.
