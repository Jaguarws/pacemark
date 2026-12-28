# Pacemark: Claude Code usage limits and token tracker

Pacemark is a free, open-source mod (plugin) for Claude Code. It shows your 5-hour and weekly usage limits, when they reset, and how many tokens you used, right in the Claude desktop app. It works on Windows and macOS, runs on your own computer, and uses no Claude tokens.

Install it from a terminal session of Claude Code:

```
/plugin install pacemark --marketplace Jaguarws/pacemark
```

[Other ways to install](#install) · [Questions](#questions) · [Privacy](#privacy)

**A slim bar above the prompt:** your 5-hour and weekly limits, when they reset, and the tokens used in this chat and today.

![The usage bar: 5-hour and weekly limits as coloured bars, then tokens in this chat and today](docs/bar.png)

**A calendar like `/stats`, but interactive:** hover over a day, or click a day, a month or a period, and every number follows. It shows which models you used, what the same tokens would cost at API prices, and can add up several computers.

![The usage calendar with a card open on one day, and totals below it](docs/calendar.png)

**A small crab:** it lives in your chat, and you can pet it, throw it, or drag it out onto your desktop. You can switch it off.

![The crab says hi, is thrown up, and lands with a rocket](docs/crab.gif)

![Five looks of the crab: standing, cheering, sweating, in love, and landing with a rocket](docs/crab.png)

*Pictures drawn by the mod's own code with made-up numbers.*

## Install

In the **Claude desktop app**: click **+** next to the prompt box, then **Plugins**, then **Add marketplace**, and enter `Jaguarws/pacemark`. Then choose **Add plugin**.

In a **terminal** session of Claude Code:

```
/plugin install pacemark --marketplace Jaguarws/pacemark
```

Then open a new chat in the desktop app's Code tab.

You need:

- the Claude desktop app, kept up to date (tested with Claude Code 2.1.358 on Windows 11, and on macOS 27)
- [Node.js](https://nodejs.org) 22.13 or newer. It counts the tokens, and it lets the crab leave the chat. Without it, the calendar stays empty and the crab stays in the chat

## Use

| Type or click | What you get |
|---|---|
| the small blue grid in the bar | the calendar in a side panel |
| `/usage-grid` | the calendar in the chat |
| `/tokens` | this chat, today and the last 7 days as text |
| `/usage-sync <folder>` | adds up several computers, see below |
| `/crab` | sends the crab home, or calls it back |

The bars turn from green to red as you get close to a limit, and a short notice appears at 80% and 95%. The small mark on each bar shows how much of the time has passed: colour beyond the mark means you are using it faster than the limit allows. The bar fits itself to the width of the message box.

## Add up several computers

Out of the box it counts only the computer it runs on. To add others:

1. Pick a folder that all your computers share, such as one in iCloud Drive, Dropbox or OneDrive.
2. On each computer, install pacemark and type `/usage-sync` followed by that folder:

```
/usage-sync ~/Dropbox/claude-usage
```

Each computer saves one small file there and updates it about every 30 minutes while a chat is open. `/usage-sync` on its own shows what is set, and `/usage-sync off` stops sharing.

## Privacy

- **It reads** Claude Code's own logs on your computer and picks out token counts, dates, model names and IDs. It does not keep or share anything you or Claude wrote.
- **For the crab**, a helper program reads where your mouse is, whether its left button is down, your screen sizes, and the size and place of your other windows, so the crab can stand on them. It never reads window titles or contents, takes no pictures of your screen, and does not read your keyboard.
- **It saves** its counts in Claude Code's own folder (`~/.claude`), and a few notes about itself: errors in the bar, and how smoothly and where the crab last moved. These notes stay on your computer.
- **It shares nothing** unless you turn on `/usage-sync`. The shared file holds your computer's name, daily token counts and costs per model, and how many chats you had.
- **It contacts nobody.** There is no tracking and no server. If you share through a cloud folder, that service copies the file like any other.

## Questions

**How do I see my Claude Code usage limits in the desktop app?** Install Pacemark. The bar above the prompt shows how much of the 5-hour and weekly limits you have used and when each one resets.

**How many tokens did I use today?** The bar shows it for this chat and for today. `/tokens` adds the last 7 days, and `/usage-grid` opens a calendar of every day your logs go back to.

**What would my usage cost through the API?** The calendar shows an estimate per model, day and month.

**Can I add up usage from more than one computer?** Yes, through any folder they share. See [Add up several computers](#add-up-several-computers).

**Does it work on Pro and Max plans?** It shows the limits that Claude Code reports for your plan. The token counts come from the logs on your computer.

**Does it send my data anywhere?** No. See [Privacy](#privacy).

**When is it not the right tool?** It does not count claude.ai chats or cloud sessions, and the bar and the crab are made for the desktop app, not the terminal.

## Good to know

- The bar and the calendar count from the same logs: every chat on every computer you added, as far back as the logs go.
- Most tokens in long chats are cache reads: Claude reading the chat again. They cost far less than new text.
- **Cost at API prices** is an estimate of what the same tokens would cost through the paid API, from [Anthropic's price list](https://platform.claude.com/docs/en/about-claude/pricing) of 23 December 2026. On a Pro or Max plan it is not a bill. A `+` after it means "at least": some of the usage has no known price, or its log is already gone.
- Cloud sessions and claude.ai chats are not counted, because their logs are not on your computer.
- **The crab** lives in your chat in the desktop app. Click it, double-click it, rub it with the mouse, or pick it up and throw it; it can stand on lines of text. It looks busy while Claude works, cheers when Claude is done, and sweats when your 5-hour limit runs low. `/crab` sends it home or calls it back. It can also leave the chat: drag it past the edge and it goes anywhere on your screens, then flies back.
- **The crab's helper** is what draws it outside the chat. It starts when you open a chat, so the crab is ready when you grab it, and uses about 150 MB of memory; a helper nobody uses ends by itself. Your computer builds its window from the source in `scripts/` the first time. On a Mac that needs Apple's command line tools (`xcode-select --install`); without them the crab stays in the chat.
- The bar, the calendar and the crab can each be switched off: in a terminal session, type `/plugin configure pacemark@pacemark`.

<details>
<summary>Advanced: share through an Obsidian vault on another computer</summary>

If one computer holds an Obsidian vault and the others reach it through an MCP server with the tools `vault_list`, `vault_read` and `vault_write`, set **Shared vault** (same command as above) to `server:folder`, for example `my-vault:Claude usage`. The computer with the vault uses **Shared folder** instead.

</details>

## If something doesn't work

- **No bar:** update the Claude desktop app, then open a new chat in the Code tab. The bar shows once Claude Code has reported your limits, which can take one message.
- **Empty calendar, or the crab won't leave the chat:** check that Node.js 22.13 or newer is installed (`node -v`), then open a new chat.
- **The crab stays in the chat on a Mac:** run `xcode-select --install`, then open a new chat.
- **Another computer is missing:** type `/usage-sync` on both and check that they show the same shared folder.

Still stuck, or have an idea? [Open an issue](https://github.com/Jaguarws/pacemark/issues). For a security problem, please [report it privately](https://github.com/Jaguarws/pacemark/security/advisories/new) instead.

## Thanks

Some ideas came from other usage mods, with the code written anew here: the time mark from [usage-rings](https://github.com/shiqkuangsan/claude-mod-usage-statusbar) and [usage-glance by RaySu](https://github.com/RaySu/usage-glance), models with cost from [token-usage](https://github.com/aliefauzan/claude-token-usage), and the most active month from [claude-code-usage-calendar](https://github.com/Brakselk/claude-code-usage-calendar).

## License

[MIT](LICENSE): free to use, change and share.

Made by a user, not by Anthropic, and not endorsed by them. Claude is a trademark of Anthropic. The crab is a fan's drawing in the style of Claude's own mascot; the MIT license covers this code, not Anthropic's characters or names.
