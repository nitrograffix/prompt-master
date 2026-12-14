# ✦ Prompt Master

A Claude Code mod that improves your rough prompt before you send it. It never sends anything: you always press send yourself.

## Use it

- Write a rough prompt in the prompt box, then click the **✦ Prompt Master** button in the row just above the box, or
- type `/prompt-master <your rough prompt>` and press Enter.

Prompt Master reads your prompt, asks up to 3 short questions (who it's for, what a great result looks like, format and length) only when they're missing, one at a time, each with clickable answers, **Skip**, and a box to type your own. Then it rewrites the prompt as **Role / Task / Context / Format / Quality check**, keeping your meaning and words, never inventing facts, and marking unknowns as `[fill this in: ...]`.

The better prompt appears above the prompt box with a one-line note on what changed:

- **Use this**: puts it in the prompt box (you still press send)
- **Edit**: change it first, then press Use this
- **Keep mine**: closes it and leaves your prompt as it was

## Install

In a terminal:

```bash
claude plugin install prompt-master --marketplace nitrograffix/prompt-master
```

Or inside Claude Code in a terminal:

```
/plugin install prompt-master --marketplace nitrograffix/prompt-master
```

Answer `y` to add the marketplace, then pick the user scope so it works in all your projects.

In the Claude desktop app: click + next to the prompt box, then Plugins, Add marketplace with `nitrograffix/prompt-master`, then Add plugin.

In the desktop app's Code tab the button appears above the prompt box once a session has started (after your first message). For the very first prompt of a new chat, type `/prompt-master <your rough prompt>`.
