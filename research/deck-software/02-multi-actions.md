# Multi-actions
How a deck tool chains several actions on one key, with delays, and what a user has to set.

## What the Elgato app does

A Multi Action is one key that runs an ordered list of actions. A user makes one by right
clicking a blank key and choosing Multi Action, or by dragging the Multi Action action onto
a key; after that a double click opens the list again. Any action can be a step, from any
category and from plugins, and the steps run top down.
(https://help.elgato.com/hc/en-us/articles/360027960912-Elgato-Stream-Deck-Multi-Actions,
https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-use-multi-actions)

Steps are edited in place, in a container that replaces the key settings while it is open
(https://forgepc.co.uk/how-to/how-to-set-up-elgato-stream-deck-software).

A Multi Action cannot hold another Multi Action. Elgato states this as a limit, so a long
routine stays one flat list of steps.
(https://help.elgato.com/hc/en-us/articles/360027960912-Elgato-Stream-Deck-Multi-Actions)

There are three places to set time:

- A Delay step, dragged between two actions, typed in milliseconds. Elgato's own example is
  recording, 1000 ms, a scene switch, 1000 ms, then start the stream.
  (https://help.elgato.com/hc/en-us/articles/360027960912-Elgato-Stream-Deck-Multi-Actions)
- A per-action virtual key press time: how long the pressed key is held before release. Too
  short and a plugin or a system hotkey misses the press.
  (https://help.elgato.com/hc/en-us/articles/7092527123725-Elgato-Stream-Deck-Customizable-Multi-Action-Delays)
- A per-action next action time: the gap between one step and the next, 100 ms by default.
  (https://help.elgato.com/hc/en-us/articles/7092527123725-Elgato-Stream-Deck-Customizable-Multi-Action-Delays)

Two Elgato pages give different ranges for that per-action time: the Multi Actions page says
2 ms to 200 ms, and the delay page says the old built-in 200 ms became a setting from 100 ms
down to 2 ms. A user cannot rely on one number, which is a lesson by itself: the app must
show the value it really uses.
(https://help.elgato.com/hc/en-us/articles/360027960912-Elgato-Stream-Deck-Multi-Actions,
https://help.elgato.com/hc/en-us/articles/7092527123725-Elgato-Stream-Deck-Customizable-Multi-Action-Delays)

A second action, Multi Action Switch, holds two sequences and runs the other one on each
press, so one key can be an on and an off. Its state is visible only through the key icon,
so users are told to change the icon per state.
(https://www.macstories.net/stories/getting-started-with-shortcuts-for-mac-and-the-stream-deck,
https://code-rebuild.com/miscellaneous/stream-deck-mac-switchbot-setup)

Stream Deck 7.0 added Key Logic, up to three actions on one key chosen by press, double
press or hold: the same wish, without a sequence.
(https://www.elgato.com/us/en/explorer/products/stream-deck/key-logic-stream-deck)

Third-party guides add the advice that matters more than the feature: keep a sequence short,
test it with the target app open, keep the single actions elsewhere on the board in case a
step fails, and never hide an irreversible step inside a chain.
(https://blog.rottenwifi.com/the-verges-favorite-stream-deck-hacks-smart-profiles-multi-actions-and-more)

## Sources

- Elgato help, Multi Actions: https://help.elgato.com/hc/en-us/articles/360027960912-Elgato-Stream-Deck-Multi-Actions and delays: https://help.elgato.com/hc/en-us/articles/7092527123725-Elgato-Stream-Deck-Customizable-Multi-Action-Delays
- Elgato explorer, How to use Multi Actions: https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-use-multi-actions
- Elgato explorer, Key Logic: https://www.elgato.com/us/en/explorer/products/stream-deck/key-logic-stream-deck
- MacStories, Multi-Action and Multi-Action Switch: https://www.macstories.net/stories/getting-started-with-shortcuts-for-mac-and-the-stream-deck
- Forge PC, step-by-step setup: https://forgepc.co.uk/how-to/how-to-set-up-elgato-stream-deck-software
- code-rebuild, Multi Action Switch in daily use: https://code-rebuild.com/miscellaneous/stream-deck-mac-switchbot-setup
- RottenWifi, practical rules for chains: https://blog.rottenwifi.com/the-verges-favorite-stream-deck-hacks-smart-profiles-multi-actions-and-more

## What Sidetone can copy

A chain answers a real soundboard wish: one tap for a small routine, for example "stop every
sound, wait 300 ms, play the air horn", or "play the intro, then turn to page 2". Today that
is three keys and a good memory.

The smallest implementation stays inside what Sidetone has:

- A new key value `chain:<id>`, next to a sound id, `folder:<id>` and `nav:<job>`, so the
  page, `deck.json` and a profile carry it with no new structure.
- One list of chains beside the folders: a name and a flat list of steps. A step is a sound,
  a folder, a navigation job, or a wait in milliseconds. One level only, like Elgato.
- The key menu gets a fifth group, Chains, and a chain key is drawn as a plate with its name
  and step count, so it never looks like a sound key.
- A runner that starts each step through the existing play path and waits with a timer, with
  one stop token per key. Back, Stop all or a second press cancel a running chain, which is
  the safety Elgato does not offer inside a chain.
- The editor shows the ordered list with a plain word for the wait ("Wait 300 ms") and the
  total length, so a user sees a routine that is too long before a show, not during it.

Do not copy the double meaning of one key yet (Multi Action Switch, Key Logic): a key that
does two different things needs a state icon and a way to see which state it is in.

## Cost

Cheap for sounds, folders and navigation with waits between them: one value type, one
runner, one small editor and tests. Expensive for steps that press keys or drive other apps,
because that needs a hotkey layer, a permission story and a queue that survives a slow app.
