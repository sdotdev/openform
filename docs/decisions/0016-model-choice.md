# 0016: The user chooses the models, and work goes nowhere else

**Date:** 27 December 2026. **Status:** decided.

## Decision

For each kind of work the user lists models, the first choice first. The rest of the list are the stand-ins they approve in advance. `crates/crew` names the model for each task, checks it again before every prompt, and never picks one that is not on the list. With no list, nothing starts.

## What counts as a model

A provider, a model name and how it is paid for. The same model on a plan and with a paid key are two entries, so that a limit on a plan never moves work to a key by itself. Limits and rejected keys belong to the account, and hold for every project.

## When a model takes no more work

- **The agent's work is saved, and its task goes on by itself:** with the next model on the list, or with the same one when its limit ends. A crash still waits for the user (0012). This does not, because the provider refused cleanly and the user made the choice in advance.
- **Tasks with no free model wait. The others go on.**
- **When the provider names no time,** openform tries again after an hour, and says that this is its own guess. A rejected key waits for the user, however long that takes.
- **A program can switch models by itself.** What it reports is held against the list too.
- **Silence** is shown after a minute without a word while a prompt is open. A running command or an open question is not silence.
- **A log is a hint, not a report.** The log of a silent agent counts as a limit only if it ends in an error that names one: `usage_limit_reached`, `insufficient_quota`, or a 429. Healthy usage lines and text of the project say the same words. The hint counts for an hour at the most. It can move work to another plan, and never to a paid key. Then the task waits, and the user is asked whether the limit is real.
- **A limit counts from when the provider reported it,** not from when the program ended. A task that every model refused rests a minute, then two, and so on up to an hour. Otherwise short limits would start it without end.
- **A model that the user takes off the list stops at once,** and the task goes on with the next.

## What is handed over

The task, its conditions and requirements, why it changed hands, what agents said to the crew, the list of changed files, and how the checks came out. The conversation is not part of it. What looks like a key is hidden, because the text goes to another provider. What others said stands under a line that calls it a report and no instruction, and cannot make headings of its own. The user sees the same text in the crew's messages, word for word.

## Money

- **openform works out the most a prompt can cost,** from the price and the most tokens, and sets it aside first. When a price goes up, prompts under way set aside more. When it goes down, they keep what they have. The same holds when a program switches to another model, and a prompt that then no longer fits the limit is ended. When nobody knows the price of the other model, the prompt counts as one without a price, and a limit on money holds the next one back.
- **A prompt on a paid key needs a limit,** or the user's own yes to a run without one. With a limit, a prompt of unknown price does not start.
- **A cost that is missing or cannot be right,** such as nothing for a paid prompt, counts as the most. It is never nothing.
- **What was set aside decides what may start. What was reported decides what must stop.** Otherwise one agent would be stopped for money that another has not spent.
- **A prompt under way can go over.** The screen says so before it happens, and by how much after.

## Usage

Only what the provider reported, with its time. After a reset, or with no report, it is unknown.

## Limits

- No log of a real limit was recorded yet. A provider can use other words, and then the agent is only shown as silent.
- Only keys of known shapes are hidden.
- Prices come from outside this crate: the provider's list or the user. A wrong price sets aside the wrong amount, until the provider reports what the prompt cost.
- An agent that never told the crew anything hands over only its files and its checks.
