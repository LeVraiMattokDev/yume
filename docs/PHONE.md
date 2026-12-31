# Yume on your phone

Two ways in: the mobile app, or the browser of the phone over Tailscale. Both open with a code from **Settings**, then **Pair a phone**, on the computer. A code works once, for 10 minutes, and is never sent as part of an address.

## The mobile app

A native app for Android and iPhone (`apps/mobile`): threads, search in titles and messages, new threads with the agent, the mode and an isolated branch, live replies, queued messages, photos, permission requests, changes with commit, merge and pull request, files, the terminal and your usage. It can hold several computers and follows the five skies and the four languages. When Bakus are enabled, you can search their conversations, send messages and answer requests from your phone. Managing Bakus and controlling their browser still require the computer, as do artifacts and MCP. On compatible iPhones, controls use Liquid Glass unless Reduce Transparency is enabled.

- Tap the folder button to group threads by project. The phone remembers the view. Tap a project heading to fold it, or use **Working** and **Needs attention** to find active agents, requests and errors. Search also matches project names and worktree branches.
- Swipe a thread to the left or hold it to pin it. Pinning a member keeps the whole family or comparison together at the top. Use **New reply** (**Unread** on a narrow phone) to find replies you have yet to open. Opening only the terminal or changes leaves them unread. Each paired computer has its own pins and reply markers on the phone.
- Open **Compare** on the thread list to follow existing comparisons and open each agent's thread. Start comparisons and keep results on the computer.
- In **Terminal**, tap a number to join a shell from your computer. The last device to open or resize it sets the number of columns and rows. Scroll sideways to read a wider screen or tap **Fit terminal to this panel** to use the phone’s size. Choose **Refresh terminals** in the menu to discover new tabs. Each tab keeps its unsent command until you leave the screen. If a replacement uses the same slot, the phone asks before bringing the draft into it. Switching tabs never sends a command. After a disconnect from an older computer that cannot list shells, tap Refresh to reconnect. If the original folder was replaced, restore it or use the menu to stop the identified shell.
- Tap a thread title for its token counts and estimated cost at API prices. **Usage**, in the settings, has the totals of every thread.
- Type `/` to insert a saved prompt into a draft. In **Settings**, the agent switches for reply suggestions and context sharing apply to the paired computer and its other clients.
- While disconnected, you can search loaded thread titles and edit drafts. Message search, sending and approvals require a connection.
- Drafts belong to the paired computer. With a service that supports delivery receipts, the phone saves a tracking ID before sending. If saving fails, the message stays in the composer. If the connection drops, Yume checks whether the computer received it when you return. Photos stay in memory, so you may have to attach them again after restarting the app.
- If you lock the phone while it connects, Yume waits until the app returns to the foreground. Tapping a notification opens the thread on the computer that sent it if the pairing and thread still exist.

The phone reaches the computer in one of these ways, and moves between those it knows by itself:

- **Tailscale**: private, with an address that never changes. `tailscale serve --bg 7420` on the computer, once.
- **Public tunnel**: from anywhere, without an account or anything to install on the phone. It needs [cloudflared](https://github.com/cloudflare/cloudflared/releases) on the computer, and is closed until you press **Open the tunnel**. Its address is new each time and can take a few minutes to exist, so a phone that only knows the tunnel pairs again after it was closed. Only the pairing and the connection of the app go through it, not `/mcp` nor the web app. The traffic is encrypted up to Cloudflare, which could read it.
- **Your own address**, given to the daemon with `YUME_PUBLIC_URL`: type it in the app with the code.

Each phone gets a key of its own, listed under **Paired phones**: remove it there and that phone is out at once. While it is paired, it can do what you can do in the app, terminal included.

**Notifications** tell you when an agent needs permission or finishes a task. On iOS without push credentials, Yume can show local alerts while the app is open and connected. Alerts when the app is closed require a build with an Expo project and push credentials for Apple or Google. Push notifications include the thread title but no message content.

**Usage**, in the settings of the app, shows what you spent per agent and per model, in cost or tokens, and the limits each agent reports. Touch the chart to read a day. The filter by agent and the detail of a model stay on the computer.

| | | | | |
| --- | --- | --- | --- | --- |
| ![The threads in the mobile app, one waits for an answer](screenshots/46-app-threads.webp) | ![A permission request in the mobile app](screenshots/47-app-approval.webp) | ![The changes of a thread in the mobile app](screenshots/48-app-changes.webp) | ![The terminal in the mobile app](screenshots/49-app-terminal.webp) | ![The usage page in the mobile app](screenshots/60-app-usage.webp) |

The app is not in the stores: build it from the source. Android needs JDK 17 or 21 and the Android SDK, iOS needs a Mac with Xcode.

A personal iPhone build can also come from the **iPhone IPA** workflow: it produces an unsigned `Yume.ipa` for a physical device. Sign it with your Apple ID (Sideloadly, AltStore, or Xcode) before installing it. The app icon is the full-bleed moon on cobalt, so iOS can mask it.

```bash
pnpm install
pnpm --filter @yume/mobile android     # builds, installs and starts it on a phone or an emulator
pnpm --filter @yume/mobile ios
```

Or in the cloud with [EAS](https://docs.expo.dev/build/introduction/), from `apps/mobile`: `npx eas-cli build --profile preview --platform android` gives an APK. For notifications, set `EAS_PROJECT_ID` to your Expo project and, on Android, `GOOGLE_SERVICES_JSON` to the path of your Firebase file, both when the app is built.

On Windows, the native build fails past 260 characters in a path: keep the repository in a short folder (`C:\y`), with `node-linker=hoisted` in `.npmrc`.

## In the browser

The daemon also serves the desktop app, so a phone on your tailnet can follow your threads, write to the agents and answer permission requests without installing Yume. Install [Tailscale](https://tailscale.com) on the computer and on the phone, then:

1. On the computer, once: `tailscale serve --bg 7420`. It gives the daemon an HTTPS address that only your tailnet reaches. If `tailscale serve status` already shows `http://127.0.0.1:7420`, there is nothing to do.
2. In Yume, open **Settings > Connection**, then **Pair a phone**, and scan the QR code with the phone's camera.
3. On an iPhone, tap **Share**, then **Add to Home Screen**, open Yume from the home screen and type the code shown on the computer: an app on the home screen does not share Safari's storage. Other phones pair as soon as the link opens.

The token is never in the QR code nor in an address. Use `serve`, not `funnel`: the daemon refuses to serve the app or to pair over Funnel. Running from the source, `pnpm -r build` builds the app the daemon serves.

The browser has the threads, their conversations and artifacts, new threads and permission requests. The terminal, files, browser and changes stay on the computer, and there are no push notifications: a request waits until you open it. A phone paired this way holds the daemon's token. **Unpair** in its Settings makes it forget it; to shut a lost phone out, delete `~/.yume/token` and restart the daemon.

| | | | |
| --- | --- | --- | --- |
| ![The threads on a phone](screenshots/43-phone-threads.webp) | ![A thread on a phone](screenshots/44-phone-thread.webp) | ![A permission request on a phone](screenshots/45-phone-approval.webp) | ![Pairing a phone from the computer](screenshots/42-pair-phone.webp) |
