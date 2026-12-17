# SWAY

Play a song with your hands, keyboard or on-screen pads. Try 39 included tracks or import your own audio. SWAY runs locally without an account or Apple Music connection.

[中文演奏指南](演奏指南.md) · [Music and cover credits](music/crate/SOURCES.md) · [Visual research](RESEARCH.md)

## First mix

Use desktop Chrome with WebGL 2 and headphones. On macOS, double-click **Open SWAY.command** or run `python3 serve.py` here. Keep Terminal open and press Control-C to stop.

Choose **Start mixing**. Tap **S** for kick and **K** for snare as the song plays. Hold **Q + W** to bend the echo rings with the wave. Release Q to leave just the echo.

## Library

Open **Library** in the footer. In **Discs**, scroll or swipe and let the records coast into place. Click the focused disc for details. In **Index**, search by song or artist, browse the left-hand list or pick a cover in the animated gallery. **Play** starts listening. **Mix** opens the stage.

In **Index**, choose **First Press** for the original nine tracks, or pick **House**, **Breaks**, **Synthwave**, **Lo-fi**, **Jazz** or **Ambient** for five instrumental tracks each. Scroll the playlist names horizontally on smaller screens. Switch the cover arrangement using the **Grid** menu next to **Play**.

Select **+ New playlist**, give it a name and tick songs in playback order. Use the pencil to rename it, change its tracks or delete it. Switching playlists changes the browser view while the current queue keeps playing. **Play** or **Mix** switches the queue to the selected playlist, which repeats after the last song. Choose **All** to return to the complete collection.

Playlist names and track references are saved in this browser for this site. For imported files, SWAY remembers the filename, size and modification time so it can match them again after a reload. Reimport the same files to hear those songs.

Drop files or choose **Import audio**. SWAY reads embedded JPEG and PNG covers in MP3, M4A and FLAC files. Choose another cover in the imported song’s details. Imports and cover changes last until reload or close. Playback depends on browser codec support.

## Gesture modes

Choose **Start mixing → Gestures**. **Flow** keeps the original controls. Switch to **Scratch** and press **Done** to play the platter. Open a palm on the left of the mirrored frame for 120 ms. Push up to play forward, pull down for reverse, stop to hold and close or remove your hand to release. On the right, pinch thumb and index and slide left to cut the output, right to reopen. Unpinch to restore the level.

Hold **Z**, **X** or **C** to pull, push or cut. Use **1–4** or the four cue pads to set or jump to a point in the current track. Hold a pad or use **Shift + number** to clear it. Cue positions are per track for this session.

To teach SWAY a movement, enable the camera in **Gestures**, choose an effect and tap **Record gesture**. When REC appears after two seconds, hold a pose or make one distinct movement in 1.8 seconds. Start side is where your hand enters the mirrored preview. Test the match, optionally name it, then **Save gesture → Done**. A saved mapping activates **Custom**. Both **Flow** and **Custom** respond to small free movements with a gentle tone sweep. Move up or right for a brighter color, down or left for warmth. Motion speed controls the strength. Saved effects take priority in Custom. Slide a held finger pose to apply a lighter tone sweep without restarting the effect. You can change effects or delete mappings in **My gestures**.

Sustained pads follow a held pose. Motion matches give a 280 ms accent. Drums and cues fire once per match. Cue tests only show a match so you can preview without moving the playhead. Up to 12 named mappings with normalized pose or path features stay in this browser. No video is saved. Clearing site data removes mappings.

## Camera controls

Play a track and choose **Enable camera**. Start with your hands on either side of the mirrored preview. Keep wrists and fingertips visible.

- **Tone** — The dashed line in the camera view is neutral. Above it, the highs brighten by up to 3 dB. Below it, they soften by up to 6 dB. The middle 8% stays neutral. A single hand controls tone. When both hands are present, use the right hand.
- **Wave** — In Flow, lift your hand once and ease it back down. The bend follows your first movement, even straight up and down. Try dipping first, or make the return slower than the lift. Larger gestures bend the track further, within a semitone. Move sideways to steer the particle crest. Pause to release.
- **Roll** — Keep your arm still and turn your wrist once and back, or ripple three or four fingers together. Try it palm-on or sideways. The label changes when the motion is recognized. If the fingertips overlap, turn slightly toward the camera. You can still play a chord or drum hit with the other hand.

- **Stereo** — Move closer to raise that channel, back to lower it. Push quickly for a left kick or right snare. Pull back between hits. To reset the palm-size baseline, leave the frame for half a second.
- **Auto accompaniment** — A light sweep adds a brief accent, coloured by the music and the motion. Continue sideways for a sustained note at one of five heights. Bounce vertically for percussion. Switch off **How to play → Hands → Auto accompaniment** to keep just your effects.
- **Flow pitch & bass** — Touch thumb to index, then spread to raise pitch by up to 5 semitones. Narrow the gap to bring it down. Touch again to reset. Close a fist for bass and up to 4 semitones down. Open to release. Each hand works on its own channel. In Manual, the original pinch filter and two-hand volume controls remain available.

## Fingers, pads and shortcuts

In **Flow**, one to three fingers can play pads as soon as the pose tracker confirms the shape. Moving through a wave suppresses new pads. Open your palm to release. Disable **How to play → Hands → Finger pads in Flow** to keep pitch, bass, waves and drums without individual finger pads. The following keys run from thumb to pinky.

- **Left** — Q low cut, W dub echo, E flanger, R reverb, T drive. A or a Manual fist freezes an echo.
- **Right** — Y bass, U ¼-beat roll, I ⅛-beat roll, O gate, P reverse. L or a Manual fist rolls half a beat.

Hold keys or tap pads to latch. **F** fuses, **B** toggles pads. Double-click a **Depth** slider to center its channel. Drag vertically for filter or flick sideways to scratch. **Space** plays or pauses. **← / →** change songs.

Choose **Synesthesia** and listen for the wings opening on a beat. Switch to **After Hours** for the moving skyline or **Undertow** for waves. Press **S** or **K** to launch sparks from either side. **Colors** follows the track or lets you set five individual colors.

Each record pairs one of nine WebGL particle forms with a palette. Imports use their audio envelope, duration, tempo and palette to generate a repeatable variation. A 16-band pass reads the track before the effects rack. Changes in the spectrum shape the particles and trigger four kinds of movement. Live pads, scratches and hand gestures have separate emitters and bend the underlying form. Mute silences the output while the track stays in motion.

## How it works

- Audio, covers and camera frames stay on device. Leaving the stage or hiding the tab stops the camera.
- [MediaPipe](vendor/NOTICES.md) tracks landmarks. [Flow](motion.js) classifies palm motion by comparing trajectories with synthetic examples using five nearest neighbors. [Wave and Roll](wave.js) respond to the first movement of the palm, wrist or fingertips. Ongoing waves can also use a local trajectory classifier to refine the center and visual rate. [Intent](intent.js) checks each hand independently before triggering pads. These classifiers do not infer emotion. [Accompaniment](accompany.js) follows estimated key and beat.
- [Accents](accents.js) compares seven audio features to [30 labelled originals](music/style-bank.js) with three nearest neighbours. The nearest style chooses a timbre, not a track identity or emotion. Rebuild with `node tests/train-styles.mjs` on macOS. Open [dynamic audio checks](tests/dynamic-audio.html) in a served browser to render synthetic hand sequences and measure actual audio output.
- The library combines [three original tracks](music/synth.py), [six CC0 recordings](music/crate/SOURCES.md) and 30 more tracks from the [day](music/day/tracks.js) and [night](music/night/tracks.js) sets. John Oestmann’s *airstream_crater* uses the artist’s album art. See [original prints](music/art/) and [day and night covers](music/prints/).
- [Three.js license](vendor/three/LICENSE) · [Color reference](https://xhslink.com/o/9rsKVVGZRI7) · [Gesture reference by MULT, featuring Terezia](https://xhslink.com/o/A9iyzvMCle2)

Deploy over HTTPS with WebAssembly MIME support. Run `node --test tests/*.test.mjs` with Node 24. Open [the offline stereo test](tests/wave-audio.html) on the local server to check pitch, channel separation and release without speaker output. Synthetic tests do not measure real-world tracking accuracy.
