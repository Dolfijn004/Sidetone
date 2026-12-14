// The Deck page has to be in the app that is built, not only in the source:
// the sidebar item, the view behind it, and the code that fills the view.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name) => readFileSync(new URL(`../dist/renderer/${name}`, import.meta.url), 'utf8');

test('the built sidebar carries a Deck item between Sounds and Audio routing', () => {
  const html = read('index.html');
  const sounds = html.indexOf('id="navSounds"');
  const deck = html.indexOf('id="navDeck"');
  const routing = html.indexOf('id="navRouting"');
  assert.ok(sounds > 0, 'Sounds is there');
  assert.ok(deck > sounds && deck < routing, 'Deck sits right after Sounds');
  assert.match(html, /<small class="navSub" id="deckNavState">/, 'the item shows its state');
});

test('the built app has the deck view the item opens', () => {
  const html = read('index.html');
  assert.match(html, /<section class="view deckView" id="deckView" hidden>/);
  assert.match(html, /<div class="deckPage" id="deckPage"><\/div>/, 'the page has a mount point');
  assert.match(html, /id="deckPillText"/, 'the header shows the deck state');
  assert.doesNotMatch(html, /id="deckCard"/, 'the old Settings card is gone');
});

test('the window switches to the deck view and fills it', () => {
  const renderer = read('renderer.js');
  assert.ok(renderer.includes("'deckPage'"), 'the page is mounted on its own element');
  assert.ok(renderer.includes("'navDeck'"), 'the sidebar item is wired');
  assert.ok(renderer.includes("setView('deck')"), 'clicking the item opens the view');
});

test('the deck page lets every control carry a sound', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Screen keys'), 'the six screen keys are listed');
  assert.ok(deck.includes('Side keys'), 'the three side keys are listed');
  assert.ok(deck.includes('Encoders'), 'the three encoder presses are listed');
  assert.ok(deck.includes('setDeckControl'), 'a picker writes the assignment');
  assert.ok(deck.includes('Remove this assignment'), 'a row can be cleared');
  assert.ok(deck.includes('EMPTY'), 'a key picture is drawn by the app itself');
});

test('the key menu can be searched, and the card says where the deck is', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('deckMenuSearch'), 'the menu has a find field');
  assert.ok(deck.includes('Find an action'), 'and it says what it does');
  assert.ok(deck.includes('filterMenu'), 'typing narrows the menu');
  assert.ok(deck.includes('deckPath'), 'the card head says which page and folder the deck shows');
  assert.ok(deck.includes('deckFit'), 'a deck with too few keys says so');
  assert.ok(deck.includes('cannot be reached from this deck'), 'in words a user understands');
});

test('the page can copy a deck report for a deck that does not work', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Copy deck report'), 'the button is on the page');
  assert.ok(deck.includes('copyDeckReport'), 'and it asks the main process for the report');
  assert.ok(deck.includes('Not supported'), 'an unknown deck gets its own state');
});

test('the page explains the rule for a held control, in Dutch', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Vasthouden herhaalt'), 'the rule is on the page');
  assert.ok(deck.includes('ms opnieuw'), 'it names the tempo from deck.json');
  assert.ok(deck.includes('stopt het geluid'), 'it says the second press stops the sound');
});

test('the page turns between the pages of the board', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('deckPageChips'), 'the page names sit in one bar');
  assert.ok(deck.includes('deckPageChip'), 'one chip per page');
  assert.ok(deck.includes("+ Add page"), 'a page can be added');
  assert.ok(deck.includes('Remove page'), 'a page can be removed');
  assert.ok(deck.includes("'turn'"), 'the bar turns the page');
  assert.ok(deck.includes('delta: -1') || deck.includes('delta: 1'), 'it turns both ways');
  assert.ok(deck.includes("'wheel'"), 'a wheel over the names scrolls through the pages');
  assert.ok(deck.includes('its own navigation keys'), 'it says the deck has its own navigation');
});

test('the page shows the navigation bar and the folders beside the keys', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes("'Navigation'"), 'the navigation card has a heading');
  assert.ok(deck.includes('deckNavBtn'), 'the three presses are buttons');
  assert.ok(deck.includes('setDeckPage({ type: \'nav\''), 'a click sends the same press as the deck');
  assert.ok(deck.includes("'Folders'"), 'the folders have a card');
  assert.ok(deck.includes('+ New folder'), 'a folder can be made here');
  assert.ok(deck.includes("'remove'"), 'a folder can be deleted here');
  assert.ok(deck.includes('Its sounds stay in the library'), 'and the page says the sounds stay');
  assert.ok(deck.includes('deckTileNav'), 'the bar is drawn on the deck in front of you');
});

test('the page can bring the Stream Dock board over', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Bring over the Stream Dock board'), 'the button is on the page');
  assert.ok(deck.includes('importStreamDockBoard'), 'and it asks the main process');
  assert.ok(deck.includes('No file on this PC'), 'a missing clip is named, not hidden');
});
