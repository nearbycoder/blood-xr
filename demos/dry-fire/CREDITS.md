# Whose work the guns are

The guns began as models that other people made and gave away. All were changed, and none of their authors has
anything to do with this demo or approves of it. Somebody who wants the models should get them where they
came from, where they are whole.

Each file was fetched without an account. The models under CC BY come from Objaverse
(<https://objaverse.allenai.org>, `huggingface.co/datasets/allenai/objaverse`), which keeps what people
published on Sketchfab for downloading with a Creative Commons licence. For each of them the author's own page
was open and said Creative Commons Attribution in December 2026. Where the origin of a model was in doubt, or
its page was gone or its licence had changed, it was left out.

| Gun | Made from | By | Licence |
|---|---|---|---|
| `pistol` | [Service Pistol](https://polyhaven.com/a/service_pistol) | Mateusz Sadek, Poly Haven | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `revolver` | [model on Sketchfab](https://sketchfab.com/3d-models/bdb6aff2a71a4dc9aa6fed2337a3cd35) | Neerhom_mod | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `pump` | [model on Sketchfab](https://sketchfab.com/3d-models/eea11de7e9d24b6683962b8388c319eb) | 8sianDude (haoliu95) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `classic` | [model on Sketchfab](https://sketchfab.com/3d-models/80a0b8a6c4314da4a7b3a7cfe6cec1d4) | egorbelous | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `frontier` | [model on Sketchfab](https://sketchfab.com/3d-models/4e17ecea2baa442b99e0a38eed7683a2) | AntonBasharkevich | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `double` | [model on Sketchfab](https://sketchfab.com/3d-models/3e0920c9b4464e828be0e35fbfe38bc8) | chamfear | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `lever` | [model on Sketchfab](https://sketchfab.com/3d-models/535126b815a4497ba8e33f94facb3345) | Sam Constance (ConstanceBespoke) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `bolt` | [Bolt Action Rifle 7.62](https://polyhaven.com/a/bolt_action_rifle_7_62) | Mateusz Sadek, Poly Haven | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `carbine` | [model on Sketchfab](https://sketchfab.com/3d-models/50d33435445e439c95e3b36e9d4bd798) | Mateusz Woliński (jeandiz) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `battle` | [model on Sketchfab](https://sketchfab.com/3d-models/1be4bb0f8c05423abdccb50b779de6e6) | Sky_Hunter | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `smg` | [model on Sketchfab](https://sketchfab.com/3d-models/7ec7e1f9656e4319b8edae0d785699ad) | Moony_State | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `flintlock` | [model on Sketchfab](https://sketchfab.com/3d-models/fd86a36f5b8748eb98da1f3df7dda85f) | Tidvis | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

`rounds` (every cartridge, case, bullet and shell, the speed loader and the stripper clip) was made for this
demo by `bake/guns.py`.

The jacket and gloves in `wear/` were made for this demo: `bake/sleeve.py` lets the cloth fall and
`bake/wear.py` draws the rest.

So were the bench and its mat (`bake/bench.py`), the grain of the hall's timber (`bake/grain.py`), the ground, trees and
sky outside (`bake/yard.py` films them, `bake/yard_pack.py` puts them together), the fire, smoke and dust
(`bake/burst.py`, `bake/fx_pack.py`), and the `dry-*` sounds (`sounds.mjs`).

The original instrumental *Last Light*, the range marshal's ten calls (`call-*`) and seven mechanical
and target sounds (`range-*`) were made for Dry Fire with OpenAI Sound. The marshal uses a VoiceCaster
catalogue voice. Each cue was edited and mixed for the range.

## What was changed

In all of them: cut into the parts that move, turned and scaled to real sizes, names and marks of makers taken
off, curved edges made finer, all pictures of a gun packed into one set, normals and pictures stored smaller,
and a light version made for looking at from afar. `bake/guns.py` has a recipe for each, which says the rest. `smg`, `lever`, `pump` and `flintlock` also have fewer triangles in their largest parts:

- `pistol`: only the clean one of its two, without its loose cartridges.
- `revolver`: two of the four windows taken out of the barrel, which is shorter for it; a screw in place of the
  medal in the grip; a red stripe made black.
- `pump`: without its two loose shells.
- `classic`: only the shut one of its two, with the open one saying how far each part goes.
- `frontier`: its barrel and cylinder blued, its wood browner.
- `double`: a second trigger, an extractor, and plain steel where only a shut gun was meant to be seen.
- `lever`: a bolt, a loading gate and a front sight, and its long range sight taken off. Its wood is warmer.
- `bolt`: without its telescope, the cloth around its butt and its loose cartridge. A date off its stock.
- `carbine`: without its telescope, radio, strap and loose cartridges. A sight to look through, an inside behind
  the port, and steel where the paint was rubbed down to copper.
- `battle`: its clip put in, a well for it, and a little more light on wood and steel.
- `smg`: without the cartridge in its chamber.
- `flintlock`: uncocked, with its pan shut.
