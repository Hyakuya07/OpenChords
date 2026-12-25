<img src="public/icon.svg" alt="" width="96">

# OpenChords

Learn a song from its recording. OpenChords works out the chords, strumming and
tab, turns the song into a jam track you can slow down, and listens to you play:
green for right, red for rushed, late, missed or wrong.

It is one app in two places:

- **On your computer** it works songs out. No graphics card is needed.
- **On your phone** it plays them. It runs no AI models, so it stays small and light.

Nothing is uploaded. Songs are stored in the browser on your computer and in the
app's private storage on your phone.

## Set up

You need Linux, macOS, or Windows with
[WSL](https://learn.microsoft.com/windows/wsl/install), about 2 GB of free disk
space, and Chrome or Edge. On Windows, run every command below inside WSL. The
commands were tested on Ubuntu.

### 1. Install Node.js 22 or newer

Check with `node --version`. If it is missing or older:

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc        # or open a new terminal
nvm install 24
```

### 2. Get the code

```sh
git clone https://github.com/Hyakuya07/OpenChords.git
cd OpenChords
npm ci
```

### 3. Start the app

```sh
npm start
```

The first start downloads the 136 MB separation model and checks it. Then open
<http://localhost:5173>. Press Ctrl+C in the terminal to stop the app; your songs
stay in the browser.

To only play songs on a phone, you also need the APK: see
[Build the Android app](#build-the-android-app).

## Prepare songs on your computer

1. Choose **Add songs** and pick your recordings (up to 10 minutes each). A draft
   chart is ready in seconds; separating the guitar takes a few minutes more.
2. Choose **Save for phone** on each finished song. Your browser downloads one
   `.openchords` file, about 16 MB per minute of music.

You can also play the songs right there in the browser.

## Play on your phone

1. Install `OpenChords.apk` (Android 8 or newer).
2. Copy the `.openchords` files to the phone, for example over USB into
   *Downloads*.
3. In the app, choose **Load songs** and select them. The app keeps its own copy,
   so you can delete the files afterwards.

Wear wired headphones when scoring, so the microphone hears your guitar and not
the song. Bluetooth headphones add a delay: run **Set up timing** if you use them.

## Build the Android app

This needs JDK 21 and the Android SDK, as well as the setup above. If you have
Android Studio, you already have an SDK: skip to step 3.

### 1. Install the JDK (Ubuntu or Debian)

```sh
sudo apt update
sudo apt install -y openjdk-21-jdk unzip
```

### 2. Install the Android SDK (Linux or WSL)

```sh
mkdir -p ~/Android/Sdk/cmdline-tools
cd ~/Android/Sdk/cmdline-tools
curl -O https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q commandlinetools-linux-11076708_latest.zip
mv cmdline-tools latest
latest/bin/sdkmanager --licenses
latest/bin/sdkmanager "platforms;android-35" "build-tools;34.0.0" "platform-tools"
```

### 3. Build

From the `OpenChords` folder:

```sh
export ANDROID_HOME=~/Android/Sdk      # on macOS: ~/Library/Android/sdk
npm run apk
```

This writes `OpenChords.apk`. It is debug-signed: fine for installing yourself,
not for an app store. A build from another computer has a different signature, so
Android makes you uninstall the old app first, which deletes its songs.

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app and reloads it as you edit. Run `npm start` once first to get the model. |
| `npm test` | Runs the tests |
| `npm run build` | Checks types and builds the web app into `dist/` |
| `npm run apk` | Builds the Android app |

Tests that compare against copyrighted recordings are skipped, because those
files are not in the repository.

## Good to know

- The **key** comes from the recording. The **capo** is worked out from which fret
  gives the easiest open chords. That is usually, but not always, what the
  artist did.
- **Up and down strokes** are inferred from timing, not heard.
- **Tab is a beta.** Dense or heavily produced songs give wrong notes.
- If the beat feels wrong, use the correction buttons at the bottom of a song.
- A strum more than half a gap late looks the same as the next strum played
  early. In fast patterns, slow the song down to get useful timing feedback.

## How it works

| Step | Where |
| --- | --- |
| Separate guitar, bass and drums (HT-Demucs 6s, CPU) | `src/analysis/separate.worker.ts` |
| Recognise chords (BTC transformer) | `src/analysis/chords.ts` |
| Beats, bars and feel | `src/analysis/rhythm.ts` |
| Key, capo and chord shapes | `src/analysis/music.ts` |
| Strumming and tab | `src/analysis/strums.ts`, `notes.ts` |
| Speed change without pitch change | `src/audio/engine.ts` |
| Hear strums, chords and notes | `src/audio/hearing.ts` |
| Song file format | `src/bundle.ts` |

## Licence

MIT: see [LICENSE](LICENSE). The code and models of others included here are
listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). Headings use
[Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (OFL 1.1).

The separation model is [HT-Demucs](https://github.com/facebookresearch/demucs),
downloaded during setup and not included here. Its code is MIT, but its weights
have no separate licence stated; check before using them commercially.
