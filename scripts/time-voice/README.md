# The voices of the live time (CLAUDE.md §20)

Run outside the repo, in a folder of its own: `npm i kokoro-js@1.2.1`, copy these files there, then

1. `node gen.mjs 0 1` makes `raw/*.wav` (resumes where it stopped; `node gen.mjs <n> 5` for n = 0–4 runs five side by side).
2. `node whisper.mjs raw` listens to every clip and prints any whose time is not exactly right.
3. `python encode.py <repo>/data/time-voice` trims, levels and encodes the new ones (needs `lame`; set its path at the top).

Changed a clip that already aired? Delete its MP3 first, then raise `TIME_VOICE_VERSION`.
