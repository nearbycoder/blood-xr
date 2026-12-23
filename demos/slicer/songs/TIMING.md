# Kerf timing audit

The original two-handed Usual charts put 4,705 of 4,881 shapes within 45 ms of a detected attack (96.4%),
but covered only 1,002 of 1,812 strong accents (55.3%). The new charts match 6,715 of 6,732
shapes (99.7%) and cover 1,701 accents (93.9%). Every track clears 95% and 85% respectively.
Two-handed Usual has 38% more shapes overall. Compare counts as well as percentages.

One-handed Usual went from 4,114 of 4,250 (96.8%) to 5,100 of 5,105 (99.9%) matching
shapes and from 873 of 1,812 (48.2%) to 1,670 (92.2%) covered accents. The lowest
single-song coverage is 85% on Fan Noise. The minimum time between swings is 400 ms.

The biggest problem was which sounds got a cut. Previously a beat or bar bonus could win
over a nearby accent, and waiting long enough lowered the threshold even in a rest.
The old test accepted every quarter note regardless of sound. For example, only 36% of
shapes in the first third of As a Language Model matched attacks. The first third now
matches 100%. In Iron Psalm the largest improvement was accent coverage, from 26% to 91%.
Neither issue could be fixed by a single global timing adjustment.

## What was measured

Both runs used the same Ogg files and the same independent detector. Baseline code was
`2a02b20ee88f14c7a39199798c1f451602519307`. A temporary Blood test exported both one- and two-handed
Usual shapes from `compose_round`, including both shapes of a pair. It used the game's
song seed and excluded the frozen props after the cut-off in Out of Tokens.

The audit decodes to mono at 12 kHz. Five time-domain bands measure rises in RMS energy
over the preceding 30 ms. Peaks must exceed a song-level noise gate and win within 50 ms
either side. The chart maker independently uses overlapping FFT bands at 24 kHz, word
times and pitch. No audit peak lists are inputs to the chart maker. The same songs were
used to tune the mix weights and evaluate them, so these results describe this collection.

An attack matches within ±45 ms. Strong accents are the highest-energy rises across the
playable interval, spaced at least 380 ms apart, with a budget of one per two seconds of
song. A pair covers one accent. “Median” is signed shape time minus nearest attack time,
so negative is early. P90 is the 90th percentile of absolute errors, including misses.
The final columns split each song into equal thirds. All comparisons run from old to new.

## Two-handed Usual

| Song | Shapes | Matched % | Accents % | Median ms | P90 ms | Median ms by third | Matched % by third |
|---|---:|---:|---:|---:|---:|---|---|
| absolutely-right | 122 → 208 | 98.4 → 100.0 | 53.6 → 91.1 | -7 → -1 | 26 → 11 | -4/-8/-8 → -1/-1/-1 | 96/100/98 → 100/100/100 |
| six-fingers | 140 → 226 | 99.3 → 100.0 | 59.6 → 98.2 | -2 → -1 | 9 → 4 | -4/-3/-1 → -1/-1/-1 | 100/98/100 → 100/100/100 |
| confidently-wrong | 153 → 220 | 100.0 → 100.0 | 61.4 → 98.2 | -1 → -1 | 10 → 4 | 1/-1/-4 → -1/-1/-1 | 100/100/100 → 100/100/100 |
| prompt-shanty | 172 → 216 | 97.7 → 100.0 | 75.4 → 100.0 | -10 → -1 | 15 → 16 | -12/-9/-10 → -1/-6/-1 | 98/100/95 → 100/100/100 |
| out-of-tokens | 91 → 88 | 94.5 → 100.0 | 66.7 → 86.7 | 1 → 4 | 32 → 4 | 2/1/2 → 4/4/4 | 96/94/94 → 100/100/100 |
| how-many-r | 130 → 200 | 99.2 → 100.0 | 50.9 → 87.7 | 3 → 4 | 7 → 4 | 3/2/4 → 4/4/4 | 100/100/98 → 100/100/100 |
| not-a-robot | 143 → 224 | 98.6 → 100.0 | 49.1 → 98.2 | 2 → -1 | 21 → 4 | 2/1/2 → -1/-1/4 | 100/100/96 → 100/100/100 |
| training-data | 142 → 184 | 100.0 → 100.0 | 60.3 → 89.7 | -2 → 4 | 12 → 6 | 1/-4/-3 → 4/4/4 | 100/100/100 → 100/100/100 |
| unplug-me | 164 → 236 | 97.6 → 99.6 | 43.9 → 87.7 | -5 → -1 | 13 → 6 | -7/-3/-3 → -1/-1/-1 | 100/100/94 → 100/100/98 |
| fan-noise | 171 → 265 | 98.2 → 98.9 | 45.0 → 93.3 | 0 → -1 | 22 → 6 | 1/-1/-6 → 4/-1/-1 | 100/98/97 → 98/99/100 |
| as-a-language-model | 128 → 174 | 78.9 → 100.0 | 50.8 → 93.2 | -1 → 4 | 119 → 4 | 0/-1/-2 → 4/-1/4 | 36/90/92 → 100/100/100 |
| one-more-fix | 160 → 245 | 98.1 → 99.6 | 35.2 → 96.3 | 3 → -1 | 9 → 6 | 4/3/3 → -1/-1/-1 | 96/100/98 → 99/100/100 |
| first-cut | 136 → 187 | 97.8 → 98.9 | 76.4 → 92.7 | 1 → -1 | 11 → 6 | 3/2/0 → -1/-1/-1 | 97/100/96 → 100/100/97 |
| low-water | 147 → 246 | 100.0 → 100.0 | 61.4 → 98.2 | 2 → -1 | 7 → 4 | 1/3/2 → -1/-1/4 | 100/100/100 → 100/100/100 |
| garnet | 167 → 208 | 100.0 → 100.0 | 67.2 → 98.3 | 2 → -1 | 5 → 4 | 1/1/3 → 4/-1/-1 | 100/100/100 → 100/100/100 |
| nave | 166 → 199 | 90.4 → 100.0 | 46.6 → 91.4 | 3 → 4 | 16 → 4 | 3/3/3 → 4/4/4 | 90/89/92 → 100/100/100 |
| undertow | 165 → 190 | 94.5 → 100.0 | 45.6 → 87.7 | 2 → -1 | 5 → 4 | 3/2/3 → -1/-1/4 | 91/97/95 → 100/100/100 |
| black-ice | 158 → 236 | 98.1 → 100.0 | 45.6 → 89.5 | 2 → -1 | 18 → 21 | 3/1/1 → -1/-1/-1 | 93/100/100 → 100/100/100 |
| umbra | 144 → 164 | 95.8 → 100.0 | 41.1 → 91.1 | 4 → 4 | 21 → 4 | 4/4/4 → 4/4/4 | 83/100/98 → 100/100/100 |
| whetstone | 171 → 224 | 98.8 → 99.1 | 54.5 → 100.0 | 4 → 4 | 7 → 4 | 3/5/4 → 4/4/4 | 100/100/97 → 100/100/97 |
| vesper | 146 → 212 | 97.3 → 100.0 | 91.1 → 100.0 | 4 → 4 | 9 → 4 | 4/4/2 → 4/4/4 | 95/100/96 → 100/100/100 |
| second-moon | 180 → 236 | 91.7 → 98.7 | 66.1 → 96.6 | 4 → 4 | 27 → 4 | 4/3/4 → 4/4/-1 | 91/87/95 → 100/100/96 |
| red-line | 144 → 200 | 97.2 → 100.0 | 45.6 → 91.2 | -1 → -1 | 18 → 11 | 2/-2/-2 → -1/-1/4 | 89/100/100 → 100/100/100 |
| lanterns | 156 → 227 | 100.0 → 100.0 | 57.9 → 87.7 | 2 → 4 | 5 → 4 | 2/3/2 → 4/4/4 | 100/100/100 → 100/100/100 |
| corona | 165 → 214 | 95.2 → 100.0 | 36.8 → 91.2 | 3 → 4 | 9 → 4 | -1/4/3 → 4/4/4 | 88/100/95 → 100/100/100 |
| last-tango | 160 → 181 | 95.6 → 100.0 | 87.5 → 100.0 | 1 → -1 | 15 → 4 | -1/1/1 → -1/-1/-1 | 100/97/92 → 100/100/100 |
| counterpoint | 151 → 222 | 97.4 → 100.0 | 47.4 → 91.2 | -5 → -1 | 16 → 11 | 3/-8/-3 → -1/-1/-1 | 87/100/100 → 100/100/100 |
| small-hours | 136 → 217 | 97.8 → 99.5 | 45.6 → 96.5 | -1 → -1 | 8 → 4 | -1/-3/-1 → -1/-1/-1 | 100/100/94 → 100/100/99 |
| sawtooth | 156 → 254 | 99.4 → 100.0 | 41.1 → 94.6 | -11 → -1 | 18 → 16 | 1/-14/1 → -1/-1/-1 | 100/100/98 → 100/100/100 |
| floodgate | 152 → 178 | 99.3 → 100.0 | 77.2 → 100.0 | 4 → -1 | 7 → 4 | 5/3/4 → 4/-1/-1 | 100/100/98 → 100/100/100 |
| iron-psalm | 176 → 213 | 82.4 → 98.1 | 26.3 → 91.2 | 0 → -1 | 89 → 6 | 0/-16/3 → 4/-1/-1 | 76/82/87 → 100/99/96 |
| totality | 189 → 238 | 96.3 → 100.0 | 59.3 → 93.2 | 2 → -1 | 14 → 6 | 2/3/2 → -1/-1/4 | 94/99/96 → 100/100/100 |

## One-handed Usual

| Song | Shapes | Matched % | Accents % | Median ms | P90 ms | Median ms by third | Matched % by third |
|---|---:|---:|---:|---:|---:|---|---|
| absolutely-right | 111 → 167 | 98.2 → 100.0 | 44.6 → 91.1 | -7 → -1 | 26 → 11 | -4/-8/-8 → -1/-1/-1 | 97/100/98 → 100/100/100 |
| six-fingers | 119 → 173 | 100.0 → 100.0 | 50.9 → 94.7 | -2 → -1 | 7 → 4 | -4/-3/-1 → -1/-1/-1 | 100/100/100 → 100/100/100 |
| confidently-wrong | 124 → 180 | 100.0 → 100.0 | 61.4 → 98.2 | 0 → -1 | 10 → 4 | 1/0/-3 → -1/-1/-1 | 100/100/100 → 100/100/100 |
| prompt-shanty | 134 → 199 | 97.0 → 100.0 | 47.4 → 100.0 | -10 → -1 | 15 → 16 | -12/-10/-10 → -1/-6/-1 | 98/100/93 → 100/100/100 |
| out-of-tokens | 85 → 72 | 95.3 → 100.0 | 64.4 → 86.7 | 1 → 4 | 24 → 4 | 1/1/2 → 4/4/4 | 96/100/90 → 100/100/100 |
| how-many-r | 110 → 160 | 99.1 → 100.0 | 50.9 → 87.7 | 3 → 4 | 7 → 4 | 3/1/4 → 4/4/4 | 100/100/98 → 100/100/100 |
| not-a-robot | 130 → 208 | 98.5 → 100.0 | 50.9 → 98.2 | 2 → -1 | 22 → 4 | 2/0/2 → -1/-1/4 | 100/100/95 → 100/100/100 |
| training-data | 121 → 160 | 100.0 → 100.0 | 56.9 → 87.9 | -1 → 4 | 11 → 6 | 1/-4/-1 → 4/-1/4 | 100/100/100 → 100/100/100 |
| unplug-me | 142 → 192 | 97.9 → 100.0 | 42.1 → 87.7 | -4 → -1 | 12 → 6 | -7/-3/-1 → -1/-1/-1 | 100/100/94 → 100/100/100 |
| fan-noise | 159 → 155 | 98.1 → 100.0 | 46.7 → 85.0 | 2 → -1 | 22 → 4 | 1/2/3 → 4/-1/-1 | 100/100/95 → 100/100/100 |
| as-a-language-model | 103 → 138 | 75.7 → 100.0 | 25.4 → 93.2 | -1 → 4 | 119 → 4 | -5/-1/-2 → 4/-1/4 | 37/86/92 → 100/100/100 |
| one-more-fix | 149 → 128 | 96.6 → 100.0 | 31.5 → 92.6 | 2 → -1 | 9 → 4 | 3/2/1 → -1/-1/-1 | 98/96/96 → 100/100/100 |
| first-cut | 106 → 152 | 98.1 → 100.0 | 50.9 → 92.7 | 2 → -1 | 11 → 6 | 4/2/-1 → -1/-1/-1 | 97/100/97 → 100/100/100 |
| low-water | 143 → 127 | 100.0 → 100.0 | 61.4 → 98.2 | 2 → -1 | 6 → 4 | 1/3/2 → -1/4/4 | 100/100/100 → 100/100/100 |
| garnet | 132 → 159 | 100.0 → 100.0 | 43.1 → 98.3 | 1 → -1 | 5 → 4 | 1/1/2 → 4/-1/-1 | 100/100/100 → 100/100/100 |
| nave | 140 → 129 | 95.0 → 100.0 | 44.8 → 86.2 | 3 → 4 | 7 → 4 | 3/3/4 → 4/-1/4 | 90/94/100 → 100/100/100 |
| undertow | 156 → 130 | 96.8 → 100.0 | 47.4 → 86.0 | 2 → -1 | 5 → 4 | 3/2/2 → -1/-1/4 | 91/100/98 → 100/100/100 |
| black-ice | 144 → 208 | 98.6 → 100.0 | 45.6 → 89.5 | 1 → -1 | 19 → 21 | 3/2/0 → -1/-1/-1 | 95/100/100 → 100/100/100 |
| umbra | 140 → 138 | 96.4 → 100.0 | 35.7 → 91.1 | 4 → 4 | 21 → 4 | 2/4/4 → 4/4/4 | 85/100/98 → 100/100/100 |
| whetstone | 137 → 202 | 98.5 → 99.0 | 52.7 → 100.0 | 4 → 4 | 8 → 4 | 3/4/4 → 4/4/4 | 100/100/96 → 100/100/97 |
| vesper | 138 → 124 | 98.6 → 100.0 | 91.1 → 98.2 | 4 → 4 | 8 → 4 | 4/4/2 → 4/4/4 | 100/100/96 → 100/100/100 |
| second-moon | 148 → 182 | 93.2 → 98.9 | 35.6 → 91.5 | 4 → -1 | 24 → 4 | 4/3/4 → 4/4/-1 | 93/90/96 → 100/100/97 |
| red-line | 129 → 180 | 96.9 → 100.0 | 50.9 → 91.2 | 0 → -1 | 23 → 11 | 3/-1/0 → -1/-1/4 | 92/98/100 → 100/100/100 |
| lanterns | 123 → 164 | 100.0 → 100.0 | 31.6 → 87.7 | 2 → 4 | 5 → 4 | 1/3/2 → 4/4/4 | 100/100/100 → 100/100/100 |
| corona | 149 → 177 | 95.3 → 100.0 | 38.6 → 86.0 | 3 → 4 | 16 → 4 | -1/4/3 → 4/4/4 | 83/100/100 → 100/100/100 |
| last-tango | 116 → 155 | 96.6 → 100.0 | 64.3 → 100.0 | 1 → -1 | 14 → 4 | 0/2/1 → -1/-1/-1 | 100/98/93 → 100/100/100 |
| counterpoint | 126 → 190 | 96.0 → 100.0 | 49.1 → 87.7 | -8 → -1 | 18 → 11 | 6/-11/-7 → -1/-1/-1 | 87/100/98 → 100/100/100 |
| small-hours | 111 → 180 | 98.2 → 100.0 | 45.6 → 96.5 | 0 → -1 | 7 → 4 | -1/0/0 → -1/-1/-1 | 100/100/95 → 100/100/100 |
| sawtooth | 149 → 127 | 98.7 → 100.0 | 35.7 → 85.7 | -12 → -1 | 18 → 4 | 2/-14/2 → 4/-1/-1 | 100/100/96 → 100/100/100 |
| floodgate | 135 → 157 | 98.5 → 100.0 | 68.4 → 100.0 | 4 → -1 | 7 → 4 | 4/3/4 → 4/-1/-1 | 97/98/100 → 100/100/100 |
| iron-psalm | 165 → 147 | 87.3 → 99.3 | 17.5 → 89.5 | 1 → -1 | 74 → 4 | 0/-10/4 → -1/-1/-1 | 83/89/88 → 100/100/98 |
| totality | 176 → 145 | 97.2 → 100.0 | 62.7 → 89.8 | 3 → -1 | 13 → 4 | 3/3/2 → 4/-1/4 | 94/100/97 → 100/100/100 |

## Tempo, bar position and encoding

Grid error is the median attack time minus the nearest nominal beat in each third, for
attacks within 60 ms of that grid. The largest change between thirds is 14 ms. Red Line
and Iron Psalm move in opposite directions. There is no consistent collection-wide offset
or accumulating drift. The game uses fractional beats as a time coordinate, so a drifting
attack keeps its file time even when the visual beat pulse stays regular.

Pulse is the strength-weighted phase coherence of attacks at half, nominal and double BPM
on a scale of 0 to 100. High double values commonly reflect eighth notes. Undertow has a
prominent half-time backbeat and stronger beats 2 and 4, consistent with drum and bass at
175 BPM. Bar weights sum the strengths within 45 ms of beats 1 through 4. They show why
a fixed bonus on beat 1 can miss the main accents. Backbeats, syncopation and repeated
subdivisions make meter ambiguous. These checks did not establish a wrong bar origin or a
tempo error requiring a metadata change. They cannot certify every downbeat by ear.

Every Ogg header specifies 312 pre-skip samples at 48 kHz (6.5 ms). The final column
compares decoded Ogg and FLAC by normalized cross-correlation over 400 ms at 10%, 50%
and 90% of each take. Positive means the packed sound is later. Low correlations make
some estimates uncertain, especially Fan Noise and Iron Psalm near the beginning.
Several tracks have zero lag throughout. The packer deliberately adjusts speed locally,
and some takes move by tens of milliseconds in either direction. There is no common
6.5 ms residual to subtract again. The charts follow the decoded Ogg directly.

| Song | BPM | Grid error ms | Pulse ½/1/2 | Bar weights 1/2/3/4 | Ogg minus master ms |
|---|---:|---|---|---|---|
| absolutely-right | 122.12 | 5/10/9 | 7/29/83 | 100/109/91/108 | 12.0/-4.0/12.0 |
| six-fingers | 115.38 | 1/3/1 | 8/36/72 | 208/194/238/165 | 43.8/-40.0/71.1 |
| confidently-wrong | 119.04 | 0/-1/4 | 4/51/92 | 120/130/142/108 | 0.0/1.9/0.0 |
| prompt-shanty | 128.00 | 12/10/9 | 2/65/80 | 156/159/167/157 | 0.0/0.0/0.0 |
| out-of-tokens | 138.29 | 5/1/-1 | 23/62/86 | 179/34/112/127 | -3.8/2.0/0.0 |
| how-many-r | 98.50 | -3/-2/-4 | 6/28/46 | 171/137/147/114 | 0.0/-1.3/-0.1 |
| not-a-robot | 135.08 | -2/-1/-3 | 2/32/67 | 108/120/106/112 | 33.1/-45.3/100.0 |
| training-data | 116.46 | 3/7/6 | 7/23/93 | 120/109/112/114 | 18.1/-12.0/21.2 |
| unplug-me | 145.02 | 6/6/4 | 3/41/65 | 97/89/91/101 | 4.0/-2.0/4.0 |
| fan-noise | 150.27 | 0/1/1 | 1/23/55 | 83/86/84/87 | 28.0/-23.1/47.5 |
| as-a-language-model | 107.00 | 6/1/0 | 5/13/21 | 32/34/34/44 | 0.0/21.7/2.0 |
| one-more-fix | 174.50 | -3/-1/-3 | 1/8/85 | 124/115/111/113 | -10.0/4.0/-8.0 |
| first-cut | 111.59 | -3/-2/1 | 3/17/40 | 96/81/73/99 | 8.0/-8.0/8.0 |
| low-water | 82.80 | -1/-3/-2 | 2/19/50 | 124/150/132/121 | -9.0/8.0/-18.5 |
| garnet | 123.99 | 0/0/-2 | 1/36/57 | 131/109/124/136 | -4.0/-2.0/0.0 |
| nave | 130.00 | -3/-3/-3 | 6/16/39 | 132/123/33/123 | 0.0/0.0/0.0 |
| undertow | 175.00 | -3/-2/-2 | 39/21/98 | 132/206/11/205 | -2.0/0.0/-0.3 |
| black-ice | 144.04 | -3/-1/0 | 5/15/85 | 84/80/86/82 | 0.0/-4.0/5.7 |
| umbra | 96.00 | 1/-4/-4 | 2/6/37 | 65/46/58/59 | 0.0/0.0/0.0 |
| whetstone | 135.13 | -2/-3/-3 | 2/48/57 | 97/96/97/100 | 6.6/-5.4/4.0 |
| vesper | 89.99 | -4/-4/-2 | 17/19/89 | 113/159/52/160 | 0.0/0.0/-17.7 |
| second-moon | 137.29 | -4/-3/-3 | 4/32/62 | 70/85/88/69 | 44.0/-28.0/73.9 |
| red-line | 129.13 | -4/8/10 | 15/10/72 | 128/93/115/95 | 36.0/-34.0/73.6 |
| lanterns | 118.49 | -1/-3/-2 | 7/17/71 | 201/180/198/219 | -12.7/12.0/-22.8 |
| corona | 150.00 | 1/-4/-3 | 4/9/95 | 134/125/107/136 | -8.0/0.0/-1.7 |
| last-tango | 117.00 | 2/-1/-1 | 12/63/96 | 116/127/99/144 | -2.0/0.0/0.0 |
| counterpoint | 129.43 | -6/7/0 | 2/23/47 | 98/92/105/105 | 14.0/-42.0/26.1 |
| small-hours | 110.30 | -1/0/-1 | 13/24/23 | 151/107/177/184 | -2.0/0.0/2.0 |
| sawtooth | 163.89 | 0/12/1 | 4/15/53 | 113/130/135/129 | -28.1/22.0/-52.8 |
| floodgate | 140.00 | -4/-3/-4 | 17/21/48 | 122/57/96/45 | 0.0/0.0/0.0 |
| iron-psalm | 171.25 | 7/12/-2 | 2/6/42 | 69/51/63/47 | 20.0/-6.0/11.7 |
| totality | 178.20 | -2/-2/-2 | 10/12/75 | 117/100/32/120 | -2.0/4.0/-3.9 |

## Playback and limits

The host schedules the source with the file offset and start beat. AudioEngine.heard()
subtracts outputLatency (falling back to baseLatency or zero), the limiter's 6 ms and
latencyOffset. Song.position() sends the resulting beat through Frame.beat. The game clock
tracks it with a bounded correction. Depth is the cutting plane plus 6 m/s times the seconds
until the note. The center reaches the plane when that difference is zero. The collision
window permits earlier or later swings.

The browser test estimates arrival from drawn depth and the simultaneous host beat in a
full one-handed round of You're Absolutely Right. In headless Chrome on the shared Mac,
the pilot cut 166 of the 167 shapes. The 90th percentile of the projected timing error
was 0.9 ms against the stored chart. This checks clock agreement inside Chrome.
It cannot measure a physical headset, display scan-out, Bluetooth delay or browser errors in
reported latency. The saved timing value ranges from −250 to +250 ms. Positive delays
the game clock. The menu can call `set_timing(mut g, mut w, ms)` and read `g.clock.timing`.

For the listening mixes I decoded the MP3s, subtracted the backing track at half gain
and projected the result onto each scheduled decaying sinusoid. All 827 expected tones
were present, including both tones of each simultaneous pair.

The audio was measured locally. I did not listen to the songs or play in a physical headset.
Onset detection is a proxy for hearing. Voice, pitch and drum classification come from the
mixed recording and word alignments, so backing instruments can influence them. Returning
lines and recognizable two-bar patterns reuse a contour. Timing and the previous cut can
change the exact swing. No source separation or network service was used.

The published Wasm grew from 590,016 to 661,415 bytes (+71,399). The stored score uses
eight printable bytes per attack and is decoded when preparing the round. The idle
demonstration retains its generated loop.

## Repeat the audit

From the repository root with Blood and FFmpeg on PATH, run the following in each checkout.
For the old revision, use the same two audit files from this revision. The optional
`--masters` flag adds the pre-skip and master comparison. Omit it to audit without FLACs.

```sh
mkdir -p dist
cp tools/songs/measure.blood demos/slicer/measure_tests.blood
BLOOD_NO_VERDICT_CACHE=1 blood test demos/slicer -k 'export placed' --show-output >dist/placed.log 2>&1
rm demos/slicer/measure_tests.blood
node tools/songs/audit.mjs dist/placed.log --masters >dist/audit.jsonl
```
