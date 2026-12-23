# Songs

`songs.json` says which take of each song is used, its tempo, difficulty and where its preview starts.
`node tools/songs/chart.mjs demos/slicer` turns it and the lossless takes in `masters/` (not in the
repository) into the `.ogg` files here and the charts in `../songs.blood`.

The songs were made for this game with ACE Music (model `acemusic-v1`) on a paid plan, in December
2026. Nobody was named or imitated in the requests. The lyrics are original.

## Kerf charts

Use Node and FFmpeg from the repository root. Link the read-only `masters/` folder containing
`<id>-<take>.flac` and the corresponding `.words.json` files for songs with lyrics. Run
`node tools/songs/chart.mjs demos/slicer --rescore` to rebuild only the stored moves from the
existing Ogg files, word timings and charts.json. Omit `--rescore` to repack the audio too.
Use `--only garnet,nave` for a subset. Optional `mix` weights in songs.json adjust the relative
importance of kick, lead, snare and hats. The default is `[1, 1, 1, 0.12]`.

For listening, run `node tools/songs/chart.mjs demos/slicer --clicks dist/clicks --only absolutely-right,prompt-shanty,undertow,iron-psalm`.
The lower click marks the left hand, the higher click the right. Both play together for pairs.
On desktop, Q brings targets forward by 10 ms and E delays them by 10 ms. The game saves the
correction across visits. Start at zero and add delay if the sound arrives late.

See the [timing report](TIMING.md) for the measurements and how to repeat them.
