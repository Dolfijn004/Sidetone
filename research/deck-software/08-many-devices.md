# Several devices at once

What happens when two decks are plugged in, and when one is added or removed. Elgato
keeps a separate active profile per device, and a profile belongs to a device type, so
two different sizes do not share a layout. Forgetting a deck can take its profiles away.

## What the Elgato app does

- Any mix of decks can be connected and used at the same time, including two of
  the same model. One deck at a time is shown for editing, picked in a device
  dropdown at the top left of the window.
- A profile is a layout for one device type: "Stream Deck Profiles are shareable
  layouts, specific to a Stream Deck device" (SDK guide), and the Marketplace
  guide says profiles are specific to the OS and the device type.
- The active profile is kept per device: the SDK switches a profile on one device
  only, `switchToProfile(ev.action.device.id, "My Cool Profile")`.
- One deck can change another deck's profile with the **Switch Profile** action:
  the user picks the target device and the profile inside that action's settings,
  then a key on the first deck switches the second one.
- The two decks are not kept in step. A user with two identical decks reports that
  editing a profile changes it for one device only, and that they copy and paste it
  to the other. The Auto Profile Switcher plugin documents the same limit: a device
  cannot switch to a profile that belongs to another device.
- A profile made for a larger deck does not scale down: profiles "do not auto-scale
  when imported to a smaller device", so a 32-key XL layout on an MK.2 has gaps or
  lands on extra pages.
- Adding a deck: it appears in the device dropdown, and a virtual or mobile deck is
  added from that same dropdown ("Add Virtual Device", "Add Mobile Device").
- Removing a deck: the Devices tab has **Forget Device**, and Elgato warns that
  "profiles associated with your virtual device will be deleted" and that the step
  cannot be undone.
- Plugins can follow the hardware: since Stream Deck 7.0 they get connect, change
  and disconnect events, and keys stay visible in the app while unplugged.
- The layout is kept on the computer, not inside the deck, so a deck moved to
  another PC arrives with no layout.

## Sources

- https://help.elgato.com/hc/en-us/articles/4424235832717-Elgato-Stream-Deck-Use-multiple-Stream-Deck-devices-at-the-same-time
  — any mix of decks at once, and decks can control each other.
- https://help.elgato.com/hc/en-us/articles/360059908112-Elgato-Stream-Deck-Switch-Profiles-On-One-Stream-Deck-using-Another-Stream-Deck
  — the Switch Profile action picks a device and a profile for that device.
- https://docs.elgato.com/streamdeck/sdk/guides/profiles — a profile is specific
  to a device, and switching names the device id.
- https://docs.elgato.com:8443/stream-deck/profiles/getting-started — profiles are
  specific to the OS and device type; no auto-scaling down to a smaller deck.
- https://docs.elgato.com/streamdeck/sdk/guides/devices — connect, change and
  disconnect events since 7.0; keys stay visible while unplugged.
- https://help.elgato.com/hc/en-us/articles/35492041288337-Elgato-Stream-Deck-How-to-Add-and-Remove-a-Virtual-Device-Virtual-Stream-Deck
  — device dropdown, Add Virtual Device, Forget Device deletes its profiles.
- https://lovato.github.io/streamdeck-auto-profile-switcher/features/multiple-devices
  — a plugin author: a device can only switch to its own profiles.
- https://www.reddit.com/r/elgato/comments/15nbzb0/stream_deck_is_possible_to_synchronize_multiple
  — a user with two decks copies a profile to the second one by hand.
- https://www.reddit.com/r/elgato/comments/1k53zwj/are_stream_deck_profiles_and_settings_saved_to
  — profiles live on the computer, not in the deck.

One disagreement worth naming: the help article "Download and use Profiles" says an
installed profile "will immediately appear in the Stream Deck window, and on any
connected device", which reads like one profile for all decks. Every technical source
above says the opposite for the active layout. Both can be true only if the installed
profile merely shows up in the list of every deck of that type.

## What Sidetone can copy

1. **Say that one board works on any deck.** Sidetone already keeps pages of 36 keys
   in `deck.json` and draws them for the connected model, with the bar adapting per
   model: exactly the problem Elgato users complain about. Promise it in the README
   and keep a test that the board returns when a larger deck replaces a smaller one.
2. **Name what the deck cannot show.** When the connected model has fewer keys than
   the page uses, the Deck card should say so: "This deck shows 6 of the 12 keys on
   this page." The snapshot already has `soundKeys` and the page keys, so this is a
   sentence, not a feature.
3. **Show which deck is being edited.** One line in the Deck card with the model
   name and key count, so a user who owns two decks knows what the drawing stands
   for. The snapshot already carries `device` and `model`.
4. **Never drop a key when a smaller deck connects.** Keep the extra keys in the
   file and only hide them from the drawing, which is what Sidetone does now.
5. **List only:** two decks at once (a second device handle, a second snapshot, a
   rule for which board a press belongs to), per-device boards, and a Forget flow.

For a first-time user: a borrowed Mini, a second PC or a later upgrade does not cost
the board, and nothing silently falls off the screen.

## Cost

Cheap: items 1 to 4 are a README paragraph, one test, and two sentences in the Deck
card built from data the snapshot already sends.
Expensive: several decks at once and per-device boards touch the device layer, the
snapshot and every write path, and need a rig with two fake decks.
