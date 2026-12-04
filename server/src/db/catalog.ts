/** Fictional demo items. Prices are in cents. */
export interface CatalogItem {
  title: string;
  description: string;
  category: string;
  startingCents: number;
}

export const CATALOG: CatalogItem[] = [
  { title: 'Sunrise Kayak Tour for Two', description: 'A guided two-hour paddle along the estuary at first light, with coffee waiting back on the dock.', category: 'Experience', startingCents: 12_000 },
  { title: 'Hand-bound Field Journal Set', description: 'Three linen-covered journals, sewn by hand, with cotton-rag pages that take ink and watercolour.', category: 'Craft', startingCents: 4_500 },
  { title: 'Signed Club Match Jersey', description: 'Worn in the season finale and signed by the whole squad. Framed, with a certificate.', category: 'Sport', startingCents: 30_000 },
  { title: 'Weekend Cabin Retreat', description: 'Two quiet nights in a timber cabin above the tree line. Wood stove, no Wi-Fi, all the stars.', category: 'Travel', startingCents: 25_000 },
  { title: 'Robotics Workshop Seats', description: 'Four seats in a Saturday build-your-first-robot workshop. Every kit goes home with its builder.', category: 'Tech', startingCents: 8_000 },
  { title: 'Vintage Rangefinder Camera', description: 'A restored 1970s rangefinder with a fresh light seal and a roll of film to get you started.', category: 'Collectible', startingCents: 9_000 },
  { title: 'Rooftop Telescope Night', description: 'An evening on the observatory roof with a volunteer astronomer. Saturn, if the sky is kind.', category: 'Experience', startingCents: 6_000 },
  { title: 'Bakery Box Subscription', description: 'A month of Saturday-morning bread and pastry boxes from the neighbourhood bakery.', category: 'Food', startingCents: 5_000 },
  { title: 'Ceramic Moon Vase', description: 'A wheel-thrown stoneware vase with a crackled ash glaze, one of a kind.', category: 'Craft', startingCents: 7_500 },
  { title: 'Risograph Print Series', description: 'A numbered set of four risograph prints in coral, teal and ink. Edition of 30.', category: 'Art', startingCents: 6_500 },
  { title: 'Walnut Desk Organizer', description: 'A solid walnut tray with brass pins, hand-finished in oil and wax.', category: 'Craft', startingCents: 5_500 },
  { title: 'Commissioned Portrait', description: 'A painted portrait of you, your family or your dog, in oils on a 40 × 50 cm linen canvas.', category: 'Art', startingCents: 20_000 },
  { title: 'Linen Tote Collection', description: 'Three heavyweight linen totes, block-printed by hand with a tidal pattern.', category: 'Craft', startingCents: 3_500 },
  { title: 'Studio Monitor Headphones', description: 'Closed-back studio headphones, donated new in box by a local recording studio.', category: 'Tech', startingCents: 11_000 },
  { title: 'Espresso Masterclass', description: 'A two-hour masterclass with the head barista: dialling in, milk texture and latte art.', category: 'Food', startingCents: 4_000 },
  { title: 'Mechanical Keyboard Kit', description: 'A hot-swappable aluminium keyboard kit with lubed linear switches and cherry-profile caps.', category: 'Tech', startingCents: 14_000 },
  { title: 'Sailing Lesson on the Bay', description: 'A half-day sailing lesson for two on a classic wooden sloop. No experience needed.', category: 'Experience', startingCents: 16_000 },
  { title: 'First-Edition Poetry Chapbook', description: 'A signed first edition from a local poet, hand-stitched and letterpress-printed.', category: 'Books', startingCents: 3_000 },
  { title: 'Vinyl Listening Session', description: 'An evening for six at the record shop after hours: you pick the crates, they pour the tea.', category: 'Music', startingCents: 7_000 },
  { title: 'Abstract Tide Painting', description: 'An acrylic on canvas, 60 × 60 cm, layered blues cut by a single coral line.', category: 'Art', startingCents: 18_000 },
  { title: 'Chef’s Table for Four', description: 'A seven-course tasting menu at the chef’s counter, wine pairing included.', category: 'Food', startingCents: 35_000 },
  { title: 'Hand-tied Fly Fishing Set', description: 'A dozen hand-tied flies in a cedar box, plus a morning on the river with the person who tied them.', category: 'Sport', startingCents: 8_500 },
  { title: 'Analog Synth Workshop', description: 'Build a small analog synthesizer in an afternoon. Solder, patch, and take it home.', category: 'Music', startingCents: 9_500 },
  { title: 'Botanical Letterpress Cards', description: 'A boxed set of twelve botanical cards printed on a 1920s press.', category: 'Art', startingCents: 2_500 },
];
