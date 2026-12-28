# A first conversation in the app, on Windows

Written on 27 December 2026 from the code on main, for someone who is not a developer. On 28 December the owner of the project did them with Codex 0.167.0 and a ChatGPT plan. The first try failed with "no rollout found for thread id", and a new session then answered. The cause and the repair are [below](#no-rollout-found).

## What is not closed

openform never lets a program use a plan or a key that you did not choose, but for these:

- **Credits at OpenAI.** When a ChatGPT Plus or Pro plan reaches its limit, Codex can go on with credits that you bought before. OpenAI does that by itself, and openform cannot see or stop it. If you have never bought credits, there are none to use. You can see them in ChatGPT under Settings, Usage.
- **What you set up in OpenCode.** openform asks nothing about paying there, because each model has its own way. If you made another model the usual one in OpenCode's own settings, openform uses that one, with your key for it. The name of the model stands beside the session once it has started. If you never set up OpenCode, it uses a free model.

## Which AI can be used now

| AI | In the chat now? | What has to be there first | Size |
| --- | --- | --- | --- |
| **Codex** | Yes | A ChatGPT plan that includes it: Plus, Pro, Business, Edu or Enterprise, says OpenAI. openform fetches the program. | 173 MB to download, 496 MB on the disk (version 0.180.0) |
| **OpenCode** | Yes, but only version 1. Tested with 1.19.6. | Nothing, and no account. openform fetches the program, and ripgrep, a small search program. | 82 MB and 2 MB to download, about 220 MB on the disk |
| Claude Code | Yes | Anthropic's Claude Code, an API key or a Claude plan, and two small downloads that openform offers | About 330 MB on the disk for Claude Code, and for openform's two downloads what Settings says |
| Gemini (Antigravity) | Not yet. openform cannot sign in there. | Nothing helps now | Not measured |
| Grok Build | Not yet, and nobody has read xAI's terms. | Nothing helps now | Not measured for use |

openform fetches Codex or OpenCode from its maker when you press for it, and only then. Claude Code you install yourself, as below. If you have one of them already, openform uses yours.

Another AI program can be added too, at the end of "AI connections", if it speaks ACP. openform promises less for one that it does not know, and says what before you add it.

**Take Codex if you pay for ChatGPT.** Take OpenCode if you want to try it for nothing. With OpenCode's usual free model, what you send may be used to improve the model, so send nothing private. Claude Code works with an API key, which costs money for each use, or with your Claude plan, for which there is a warning below.

## 1. Install openform

1. Open the installer that you were given. It ends in `.exe`.
2. Windows may say that it does not know the publisher, because openform is not signed yet. Choose "More info", then "Run anyway". Do that only for the file that you got from this project.
3. Open openform from the Start menu.

## 2a. Get Codex or OpenCode

1. Open Settings, the gear at the top, and go to "AI connections".
2. On the card of the one that you want, read what is fetched, from where and how big it is. Then press "Get Codex" or "Get OpenCode".
3. Wait until the card says what to press next. You can stop the download, and carry on later from where it was.

That is all. There is nothing to unzip and nothing to type.

## 2b. Or get Claude Code

1. Press the Windows key, type `PowerShell`, and open it.
2. Paste this line, which is [Anthropic's own](https://code.claude.com/docs/en/setup), and press Enter:

   ```
   irm https://claude.ai/install.ps1 | iex
   ```

3. In openform, open Settings, go to "AI connections", press "Look again" on the card of Claude Code, and then "Get what Claude Code needs here".
4. **With your Claude plan:** in PowerShell, type `claude auth login`, press Enter, and sign in on Anthropic's page. openform takes no part in that.
5. **With a key:** make an API key in the [Claude Console](https://platform.claude.com). Anthropic charges for each use of it. You can set a limit for spending there, and that is a good idea.

**About the plan:** Anthropic lets you sign in to Claude Code with your own plan. But for apps that are built like openform, [its page](https://code.claude.com/docs/en/legal-and-compliance) asks for an API key. So the plan is probably allowed, and that is not certain. The risk is to your Claude account. openform says so before you can choose it.

## 3. Set it up in openform

1. Open Settings, the gear at the top, and go to "AI connections". If you installed a program yourself while Settings was open, press "Look again".
2. **For Codex:** choose "My plan". Then press "Sign in". openform first asks whether it may start Codex. Press "Allow once". Your browser opens OpenAI's page, where you sign in to ChatGPT. After that openform asks once more, to look whether it worked. openform never sees your password. This also signs in Codex itself on this computer.
3. **For OpenCode:** there is nothing to choose and nobody to sign in.
4. **For Claude Code with a key:** choose "An API key", paste your key, and press "Keep the key". It goes into Windows' own Credential Manager. openform does not show it again. **With your plan:** choose "My plan", read the warning, and press "Use my plan all the same".
5. Press "Check". It costs nothing. When openform asks to start the program, press "Allow once". It should say "Ready".

## 4. Talk to it

1. Close Settings. Make a new project, or open one that you can do without. An agent works in the project's own folder.
2. In the chat, choose the program and press "Start a session".
3. openform asks whether it may start the program. It says that the program has no sandbox on this computer, which means that it could change any file that you can. On Windows that is always said. Read it, then press "Allow once", or "Deny" if you do not want that.
4. Write a message, for example "What is in this project? Change nothing." Press Enter. If the session is not ready yet, the message is sent as soon as it is.
5. If the agent wants to run a command or change a file, it asks, and nothing happens until you answer. "Deny" is always safe.

## 5. Stop it

- **"Stop"** ends the answer that is being written, and any command that it began. The session stays, and you can go on.
- **Closing openform** ends the program and all that it started.
- **"Turn off"** in Settings, under "AI connections", ends it and keeps it from starting again.

## What the first message costs

- **Codex with "My plan":** no extra money. It uses a part of your plan's limit, more than the few words that you write, because Codex sends its own instructions and what it reads along. How large that part is was not measured. The credits above are the exception.
- **OpenCode with its usual free model:** nothing. The model is free for a limited time, says OpenCode.
- **Claude Code with your key:** Anthropic charges your key for each message, and for what Claude Code reads along.
- **Claude Code with your plan:** no extra money, and a part of your plan's limit. If you let Anthropic charge for use beyond the limit, that counts here too.
- "Check" sends no message. "Test with a short request" sends one.

## How the rest is closed

Each of these was looked at in the code, and has a test that fails when the rule is taken out.

| The way | What happens | Test |
| --- | --- | --- |
| A key in the settings of the computer, such as `OPENAI_API_KEY` | No program ever gets it | `a_program_gets_only_what_it_needs` |
| Nobody chose between plan and key | The program does not start | `only_what_the_user_chose_is_used` |
| Codex is signed in with a key, and you chose your plan, or the other way round | No session opens, and it says why | `what_the_user_did_not_choose_is_not_used`, and with the real Codex `codex_is_not_used_with_what_the_user_did_not_choose` |
| The sign-in of Codex changes while a session is open | It is looked at again, and the session ends if it does not fit | `a_change_of_account_is_looked_at_again` |
| Codex's settings name another service that takes the ChatGPT sign-in too | No session opens with "My plan" | `a_plan_is_not_used_with_another_service` |
| OpenCode names each session with a second model, which costs money for someone with a key of OpenCode's | That naming is off | `opencode_uses_only_the_model_of_the_session`, with the real OpenCode |
| A project brings settings of its own for Codex or OpenCode | Neither reads them | `every_action_waits_for_an_answer` and `a_project_can_make_codex_neither_run_nor_allow_anything`, with the real programs |
| An agent goes on by itself after its answer, and uses the AI with nobody there | openform ends it | `an_agent_that_works_without_a_prompt_is_ended` |

| A command that Claude Code runs looks for your key | It is not given to commands. A program that you allow could still find it in other ways, because it runs as you. | `a_command_of_claude_code_does_not_get_the_key`, with the real Claude Code |
| Claude Code would use something else than what you chose | No session opens, and it says why | `claude_code_opens_nothing_before_it_said_who_pays` |
| Your Claude plan is used before you read the warning | openform refuses it | `a_plan_with_a_warning_is_used_only_after_a_yes_to_it` |

Two more were tried by hand with the real programs and made-up keys, and have no test yet: a file named `.env` in the project does not give OpenCode 1.19.6 a key, and one in Codex's own folder does not sign Codex 0.180.0 in.

## "No rollout found"

Codex gives a session its name at once, but keeps it only from the first request on. openform kept that name, and after its project was closed it asked Codex to go on with a session that Codex had never kept. Codex 0.167.0 and 0.180.0 both refuse that, and so does Claude Code in its own words. OpenCode, Antigravity and Grok keep such a session.

Now openform opens a new session in that case and says that the agent remembers nothing of before. A message to a session that has ended starts it again and is sent when it is ready. The tests `a_session_that_nobody_used_can_be_gone_on_with` and `a_session_cut_off_in_its_first_turn_can_be_gone_on_with` do that with the real programs, Codex 0.167.0 among them, with made-up keys and a stand-in for the AI.

## Not tested

- The repair with a real account, and by hand on Windows.
- How Codex 0.180.0 says that a real ChatGPT plan is in use. If it says so in another way than openform expects, no session opens, and nothing is paid.
- Whether Codex tells openform at once when its sign-in changes in another window.

## Sources

Read on 27 and 28 December 2026: [Claude Code, how to install](https://code.claude.com/docs/en/setup), [Codex, how to install](https://github.com/openai/codex#readme), [Codex, plans and credits](https://learn.chatgpt.com/docs/pricing), [OpenCode, its models](https://opencode.ai/docs/zen/), [OpenCode, how to install](https://opencode.ai/docs/). The sizes of Codex, OpenCode and ripgrep are from the files themselves.
