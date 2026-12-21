# Voice

Dictate into a session's composer with the browser's own speech recognition: the words land in the message field to edit before sending.

## What it adds

- **A microphone button** beside Send, in every composer. Press it and speak; press it again, or press Escape, to stop.
- **The command Dictate** (`mod+shift+e`: Cmd+Shift+E on a Mac, Ctrl+Shift+E elsewhere), for the composer the focus is
  in. Change the key in your settings, under Keyboard shortcuts.
- **Dictation language** in your settings (Preferences, Voice), kept with your Pi preferences, so it follows you to
  every browser. Automatic is Pi's language with your browser's region, or your browser's language where Pi shows
  English and your browser has none.

## How it behaves

- Words not final yet show before the button, in italics. The final ones go into the field at the caret, with a space
  where the text needs one. What you type meanwhile stays.
- It never sends the message.
- It listens until you stop it. When the browser ends a recognition by itself, a new one starts. It stops after 3
  recognitions in a row without a word, or 30 seconds without one.
- It also stops when the page goes out of sight, when you leave the conversation, and when you start dictating in
  another composer.
- The last words can arrive a moment after you stop. Wait for them before you send, or they land in the next message.
- When it can't listen it says why before the button: the microphone is blocked, there is none, the speech service can't
  be reached, the page is not on https.

## Where it works

The button shows only where the browser has the speech recognition API (`SpeechRecognition` or
`webkitSpeechRecognition`).

| Where | |
| --- | --- |
| Chrome | Yes. Needs https (or localhost) and the network. |
| Safari on a Mac | Yes, with Dictation (or Siri) on in the system settings. |
| iPhone and iPad, in Safari or from the Home Screen | With Dictation (or Siri) on. On iOS 27 often only the first dictation after opening the app hears anything ([WebKit bug 321436](https://bugs.webkit.org/show_bug.cgi?id=321436)): close the app completely and open it again, or use the microphone on the keyboard. |
| An app showing Pi in a WebKit view | Only if the app's `Info.plist` has `NSSpeechRecognitionUsageDescription` and `NSMicrophoneUsageDescription`. |
| Firefox | No button. |

## Privacy

The browser does the listening. **Its speech engine may send what you say to the browser's vendor**: Chrome sends the
audio to Google. Safari uses Apple's recognizer, on the device where the device can for that language, else on Apple's
servers. This plugin gets only text, puts it into the message field, and stores and sends nothing: no audio reaches
your Pi, and there is no speech service or key to set up.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page   # with a stand-in for the browser's recognition: no microphone needed
```
