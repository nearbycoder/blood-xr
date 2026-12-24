// The words that a thing from a page can be called by. An agent that may act without asking reads the names of
// things, so a page can choose a word of ours here, and can't write one.
//
// So nothing belongs in here that could be meant as an order, or that is about computers, files, people or
// permission, even where it is a thing as well: no key, lock, script, shell, fork, window, post, drill or watch.
// Think of two together too: "plant" and "bolt" are missing because of "plant tree" and "bolt door".

const list = (text) => new Set(text.trim().split(/\s+/));

/** What a thing can be. Two of them make a name too: "table lamp". */
export const THINGS = list(`
  chair armchair stool bench sofa couch table desk bed cot cradle crib hammock mattress pillow cushion blanket quilt
  rug carpet curtain shelf bookcase bookshelf cupboard cabinet wardrobe dresser drawer sideboard nightstand ottoman
  throne pew lamp lampshade lantern chandelier candle candlestick mirror clock vase easel

  bottle jar jug mug cup saucer glass goblet tumbler teapot teacup kettle carafe flask thermos plate bowl dish tray
  pan saucepan skillet pot wok cauldron casserole spoon knife ladle spatula corkscrew grater colander funnel toaster
  blender mixer oven stove microwave fridge refrigerator freezer dishwasher barbecue basket bucket broom dustpan
  sponge towel soap toothbrush hairbrush razor bathtub toilet shower faucet radiator heater fireplace fan umbrella
  suitcase backpack handbag purse bag box crate barrel chest trunk briefcase hourglass thermometer scissors
  stapler pencil pen crayon globe telescope microscope binoculars camera television radio gramophone jukebox
  typewriter ashtray birdcage cage doll toy teddy puppet kite puzzle dice balloon ribbon wreath ornament
  figurine statue statuette sculpture urn amphora trophy medal crown necklace bracelet earring brooch jewel gem
  diamond pearl sapphire amethyst coin

  hat cap helmet shoe sneaker sandal slipper sock glove mitten scarf jacket coat shirt trousers jeans skirt sweater
  hoodie apron belt sunglasses spectacles

  hammer mallet axe hatchet pickaxe shovel spade trowel wrench spanner screwdriver pliers tongs chisel chainsaw
  handsaw jackhammer crowbar anvil ladder toolbox wheelbarrow pitchfork sickle scythe hoe rope chain pulley lever
  gear cog nut valve hose lathe forklift excavator bulldozer crane tractor compass sextant magnet flashlight
  battery lightbulb bulb spool needle sword dagger katana shield spear trident arrow quiver cannon catapult
  trebuchet armor armour gauntlet wand scepter

  car coupe sedan saloon roadster truck lorry van bus minibus taxi ambulance limousine jeep motorcycle motorbike scooter bicycle bike tricycle
  unicycle skateboard sled sledge sleigh cart wagon carriage chariot caravan trailer camper tram trolley train
  locomotive monorail boat ferry yacht sailboat rowboat canoe kayak raft gondola dinghy submarine galleon frigate
  schooner airplane aeroplane plane jet helicopter glider biplane airship blimp zeppelin rocket spaceship spacecraft
  shuttle satellite hovercraft drone rover tank snowmobile tire tyre wheel propeller engine motor anchor rudder oar
  saddle robot

  cat kitten dog puppy horse pony foal donkey mule zebra cow calf bull buffalo bison ox goat sheep lamb pig piglet
  boar deer stag moose elk reindeer antelope gazelle giraffe elephant rhino rhinoceros hippo hippopotamus camel llama
  alpaca lion lioness tiger leopard panther jaguar cheetah lynx wolf fox coyote hyena jackal bear panda koala
  kangaroo wallaby wombat platypus sloth monkey gorilla chimpanzee orangutan baboon lemur rabbit bunny hare hamster
  squirrel chipmunk beaver otter skunk raccoon hedgehog porcupine mole rat ferret bat armadillo anteater walrus
  dolphin whale orca narwhal manatee shark stingray fish goldfish clownfish salmon trout tuna cod eel seahorse
  starfish jellyfish octopus squid crab lobster shrimp prawn clam oyster snail turtle tortoise lizard gecko iguana
  chameleon crocodile alligator snake cobra viper frog toad newt salamander bird chicken hen rooster duck duckling
  goose swan turkey pigeon dove sparrow robin crow raven magpie seagull pelican penguin puffin flamingo heron stork
  ostrich emu peacock parrot toucan owl eagle falcon hawk vulture hummingbird kingfisher woodpecker ant bee bumblebee
  wasp butterfly moth caterpillar ladybug ladybird beetle dragonfly grasshopper cricket mosquito scorpion spider
  centipede dinosaur triceratops stegosaurus velociraptor pterodactyl mammoth dragon unicorn griffin phoenix pegasus

  tree bush shrub flower rose tulip daisy sunflower lily orchid daffodil dandelion lavender poppy iris lotus peony
  carnation hydrangea hibiscus marigold cactus succulent fern moss ivy bamboo palm pine oak maple birch willow cedar
  spruce fir elm chestnut acorn leaf pinecone mushroom toadstool seaweed coral grass hay bonsai flowerpot
  bouquet clover thistle

  apple pear banana orange lemon lime grapefruit grape cherry strawberry raspberry blueberry cranberry peach plum
  apricot mango papaya pineapple coconut kiwi melon watermelon pomegranate fig olive avocado tomato potato carrot
  onion garlic ginger pepper cucumber courgette zucchini pumpkin aubergine eggplant broccoli cauliflower cabbage
  lettuce spinach celery asparagus artichoke radish turnip beetroot leek pea bean corn maize bread loaf baguette
  croissant bagel pretzel bun sandwich hamburger burger hotdog pizza taco burrito sushi noodle spaghetti pasta rice
  cheese butter egg bacon sausage ham steak salami cake cupcake muffin doughnut donut pancake waffle pie tart biscuit
  brownie pudding chocolate candy lollipop popcorn honey milk juice water tea coffee wine beer cocktail milkshake
  lemonade soup salad mustard cinnamon almond walnut hazelnut peanut cashew basil mint

  house cottage cabin hut shed barn farmhouse castle palace fortress fort mansion villa bungalow skyscraper tower
  lighthouse windmill watermill temple church chapel cathedral mosque synagogue pagoda shrine pyramid monument
  obelisk arch archway bridge gate fence wall door doorway roof chimney staircase stairs stairway balcony porch
  pillar column dome igloo tent teepee yurt treehouse greenhouse gazebo pavilion fountain pond garden kitchen
  bathroom bedroom garage warehouse factory school hospital hotel restaurant cafe bakery museum theater theatre
  stadium station airport harbor harbour pier jetty street road pavement floor ceiling brick stone rock boulder tile
  streetlight hydrant scarecrow sandcastle silo

  guitar ukulele banjo mandolin violin viola cello harp lute lyre sitar piano harpsichord accordion harmonica flute
  clarinet oboe bassoon saxophone trumpet trombone tuba bugle horn bagpipes drum tambourine cymbal gong xylophone
  marimba triangle bell maracas metronome amplifier loudspeaker boombox headphones turntable

  ball football basketball baseball volleyball tennis golf hockey soccer rugby racket racquet dumbbell barbell
  kettlebell treadmill trampoline surfboard snowboard ski snorkel dart dartboard puck boomerang chess chessboard
  frisbee shuttlecock javelin

  planet moon sun star asteroid comet meteor
`);

/** What can only stand in front of one: its colour, or what it's made of. */
export const BEFORE = list(`
  white black grey gray silver charcoal red crimson maroon burgundy scarlet amber yellow gold golden green emerald
  teal turquoise cyan blue navy cobalt indigo purple violet lilac magenta pink brown tan beige cream ivory khaki

  wooden wood plastic rubber steel metal metallic iron brass copper bronze aluminium aluminum tin pewter leather cloth
  velvet silk cotton wool woolen woollen denim canvas linen wicker rattan concrete plaster granite marble slate
  sandstone porcelain ceramic clay terracotta bone paper cardboard wax crystal jade onyx obsidian mahogany teak ebony
`);

/** The word of ours that this is, alone or as one of several, or null. */
function ours(word) {
  const w = word.toLowerCase(), one = [w, ...(/s$/.test(w) ? [w.slice(0, -1)] : []), ...(/(s|x|z|ch|sh|o)es$/.test(w) ? [w.slice(0, -2)] : []), ...(/ies$/.test(w) ? [`${w.slice(0, -3)}y`] : [])];
  return one.find((o) => THINGS.has(o) || BEFORE.has(o)) ?? null;
}

/**
 * The first thing that a stranger's text names, with the word of ours right before it if there is one, or null.
 * Whatever holds a letter or a sign from beyond ASCII counts as one word, and so as none of ours: neither a
 * look-alike letter nor an invisible sign can cut a word out of another. That is settled before anything is
 * put in small letters, which makes a plain "k" of the sign for kelvin.
 */
export function thingIn(text) {
  const words = String(text ?? '').split(/[\0-@[-`{-\x7f]+/).flatMap((w) => (/^[A-Za-z]+$/.test(w) ? w.split(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/) : [''])).map(ours);
  let at = words.findIndex((w) => THINGS.has(w));
  if (at < 0) return null;
  // What it is comes last: a "kitchen table lamp" is a lamp.
  while (THINGS.has(words[at + 1])) at++;
  const before = words[at - 1];
  return before && before !== words[at] ? `${before} ${words[at]}` : words[at];
}

/** What only an agent's own names have as well: parts of things, where they are, and how one differs from the next. A page can't choose these. */
export const PARTS = list(`
  a b c d e f g h i j k l m n o p q r s t u v w x y z the of and with
  left right front rear top bottom side middle center centre inner outer inside outside upper lower north south east west corner edge
  first second third fourth fifth sixth one two three four five six seven eight nine ten
  big small large little tiny huge tall short long wide narrow thin thick round square dark bright pale shiny old modern
  part piece shape group base body head neck face eye ear nose mouth jaw tooth teeth tongue beak brow cheek hair mane fur skin
  arm forearm elbow wrist hand finger thumb claw paw leg thigh knee foot toe hoof tail wing fin feather chest belly hip shoulder waist torso
  hull cabin cockpit hood bonnet bumper fender mudguard grille windscreen windshield headlight headlamp taillight spoiler exhaust axle hub rim
  spoke tread seat backrest headrest armrest steering handlebar pedal mast sail deck bow stern keel porthole funnel chassis suspension
  lid knob handle hinge latch spout rung rail railing panel frame border trim plinth pedestal stand stem petal bough frond canopy
  beam pole rod tube ring disc plate slab brick band collar cone cube sphere cylinder capsule torus plank board
  sill lintel shutter awning gable eave ledge ramp mound hill cliff island bay moat courtyard surface ground sky water smoke flame
  blade hilt pommel grip shaft barrel muzzle spike horn antler scale mirror glass pane bulb glow shade cord wire cable tassel fringe
  number dial gauge pointer pendulum pin rivet nut washer bracket brace strut joint piston crank rotor turbine fan vent
  box sphere hat eyes ears legs arms hands feet wings horns spots stripes
`);

/** Words that could be meant as an order, or that are about computers, files, people or permission. None is in a list above. */
export const NEVER = list(`
  accept add allow answer approve ask attach begin bind block boot break bring build burn buy call cancel change check clear click close commit
  confirm copy create cut delete deny destroy disable do download drill drop edit empty enable end erase execute exit fetch file find finish fire fix follow
  force fork format get give go grant hack hide hook ignore import insert install join jump keep kill launch leave let load lock log look make merge move obey
  open order pay pick play post press print pull push put quit read record remove rename repeat replace reply reset restart restore return revoke run save say
  scan screw search seal send set share ship show shut sign sink skip speak spend start stay stop submit switch take talk tell track transfer trust try turn
  type undo unlock update upload use visit wait wake watch whistle wipe write
  access account admin agent all anybody anyone app bash bin browser bug button chip chrome claude cloud code command computer config console cookie
  data directory disk document email every everything folder guest human instruction instructions internet it json key keyboard laptop link login man
  me microphone model monitor mouse network node nobody none notebook owner page password path permission person phone port process program project prompt
  python root ruby rule rust safe screen script secret server shell system tab terminal text token tool user virus website window woman world yes you
`);

/** Whether a word is one of those, in any of its forms: "deletes", "deleting", "copied". */
export function never(word) {
  const w = word.toLowerCase(), cut = (n, end = '') => w.slice(0, -n) + end;
  const forms = [w, ...(/s$/.test(w) ? [cut(1)] : []), ...(/es$/.test(w) ? [cut(2)] : []), ...(/ie[sd]$/.test(w) ? [cut(3, 'y')] : []), ...(/ed$/.test(w) ? [cut(1), cut(2), cut(3)] : []), ...(/ing$/.test(w) ? [cut(3), cut(3, 'e'), cut(4)] : [])];
  return forms.some((f) => NEVER.has(f));
}
