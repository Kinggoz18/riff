/**
 * Whether a prompt names a place of its own. A project's place is added to a take only for what the take leaves open: two
 * places in one prompt came back as two pictures in one frame. The test is general (a label, or a locative phrase ending on
 * a kind of place), never a list of the project's own words.
 */
const LABEL = /(?:^|[\s.;])(?:setting|location|place|scene|int\.|ext\.|interior|exterior)\s*[:.]\s*\S/i;
const KIND = "kitchen|room|bedroom|bathroom|hallway|corridor|office|studio|street|road|alley|avenue|square|plaza|park|garden|yard|forest|wood|woods|jungle|beach|shore|coast|sea|ocean|lake|river|desert|mountain|mountains|hill|valley|field|meadow|farm|barn|city|town|village|house|home|apartment|flat|cabin|cottage|hut|tent|castle|palace|temple|church|mosque|school|classroom|library|hospital|clinic|lab|laboratory|factory|warehouse|workshop|garage|shop|store|market|mall|supermarket|restaurant|cafe|café|diner|bar|pub|club|hotel|lobby|theatre|theater|cinema|stage|arena|stadium|gym|court|pool|rooftop|roof|balcony|terrace|porch|basement|attic|cellar|elevator|stairwell|station|airport|platform|harbour|harbor|dock|pier|port|bridge|tunnel|cave|car park|parking lot|lot|car|bus|train|plane|boat|ship|spaceship|cockpit|subway|metro|highway|motorway|sidewalk|pavement|courtyard|playground|campsite|vineyard|orchard|greenhouse|cemetery|museum|gallery|bank|prison|cell|ring|dojo|salon|bakery|laundromat|pharmacy|rink|swamp|island|cliff|canyon|glacier|tundra|savannah|prairie|countryside|suburb|neighbourhood|neighborhood|downtown|skyline|space|planet|moon";
const LOCATIVE = new RegExp(`\\b(?:in|inside|at|on|outside|into|through|across|along|by|near|beside|under|above)\\s+(?:a|an|the|her|his|their|my|our|its|some)\\s+(?:[\\p{L}'-]+\\s+){0,3}(?:${KIND})\\b`, "iu");

export function namesOwnPlace(text: string): boolean {
  return LABEL.test(text) || LOCATIVE.test(text);
}
