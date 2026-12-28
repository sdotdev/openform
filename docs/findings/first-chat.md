# A first conversation in the app, on Windows

Written on 27 December 2026 from the code on main, for someone who is not a developer. On 28 December the owner of the project did them with Codex 0.167.0 and a ChatGPT plan. The first try failed with "no rollout found for thread id", and a new session then answered. The cause and the repair are [below](#no-rollout-found).

## What is not closed

openform never lets a program use a plan or a key that you did not choose, but for these:

- **Credits at OpenAI.** When a ChatGPT Plus or Pro plan reaches its limit, Codex can go on with credits that you bought before. OpenAI does that by itself, and openform cannot see or stop it. If you have never bought credits, there are none to use. You can see them in ChatGPT under Settings, Usage.
- **What you set up in OpenCode.** openform asks nothing about paying there, because each model has its own way. If you made another model the usual one in OpenCode's own settings, openform uses that one, with your key for it. The name of the model stands beside the session once it has started. If you never set up OpenCode, it uses a free model.

## Which AI can be used now

| AI | In the chat now? | What has to be there first | Size |
| --- | --- | --- | --- |
| **Codex** | Yes | OpenAI's Codex program, and a ChatGPT plan that includes it: Plus, Pro, Business, Edu or Enterprise, says OpenAI | 209 MB to download, 603 MB on the disk (version 0.180.0) |
| **OpenCode** | Yes, but only version 1. Tested with 1.19.6. | The OpenCode program and ripgrep, a small search program. No account. | 82 MB and 2 MB to download, about 220 MB on the disk |
| Claude Code | Not yet. A part between it and openform is not in the app. | Nothing helps now | About 330 MB on the disk |
| Gemini (Antigravity) | Not yet. openform cannot sign in there. | Nothing helps now | Not measured |
| Grok Build | Not yet, and nobody has read xAI's terms. | Nothing helps now | Not measured for use |

openform downloads none of them. You get them from their makers, as below.

**Take Codex if you pay for ChatGPT.** Take OpenCode if you want to try it for nothing. With OpenCode's usual free model, what you send may be used to improve the model, so send nothing private.

## 1. Install openform

1. Open the installer that you were given. It ends in `.exe`.
2. Windows may say that it does not know the publisher, because openform is not signed yet. Choose "More info", then "Run anyway". Do that only for the file that you got from this project.
3. Open openform from the Start menu.

## 2a. Get Codex

1. Press the Windows key, type `PowerShell`, and open it.
2. Paste this line, which is [OpenAI's own](https://github.com/openai/codex#readme), and press Enter:

   ```
   powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
   ```

3. Wait until it says that it is done. If it asks whether to start Codex, say no. Close the window.

## 2b. Or get OpenCode

The button on OpenCode's own site gives version 2, which openform refuses for now, because its rules for asking you were not tried there. So take these two files:

1. [opencode-windows-x64.zip](https://github.com/anomalyco/opencode/releases/download/v1.19.6/opencode-windows-x64.zip), from OpenCode's [page for 1.19.6](https://github.com/anomalyco/opencode/releases/tag/v1.19.6).
2. [ripgrep-16.0.0-x86_64-pc-windows-msvc.zip](https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-pc-windows-msvc.zip), from ripgrep's [page for 16.0.0](https://github.com/BurntSushi/ripgrep/releases/tag/16.0.0).
3. Press the Windows key and R together, type `%USERPROFILE%`, and press Enter. A folder opens. Make a folder named `.local` in it, and in that one a folder named `bin`.
4. Open each zip file, and drag `opencode.exe` and `rg.exe` into that `bin` folder. `rg.exe` is one folder deeper in its zip file.

## 3. Set it up in openform

1. Open Settings, the gear at the top, and go to "AI connections". If your program says "Not installed", press "Look again".
2. **For Codex:** choose "My plan". Then press "Sign in". openform first asks whether it may start Codex. Press "Allow once". Your browser opens OpenAI's page, where you sign in to ChatGPT. After that openform asks once more, to look whether it worked. openform never sees your password. This also signs in Codex itself on this computer.
3. **For OpenCode:** there is nothing to choose and nobody to sign in.
4. Press "Check". It costs nothing. When openform asks to start the program, press "Allow once". It should say "Ready".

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

Two more were tried by hand with the real programs and made-up keys, and have no test yet: a file named `.env` in the project does not give OpenCode 1.19.6 a key, and one in Codex's own folder does not sign Codex 0.180.0 in.

## "No rollout found"

Codex gives a session its name at once, but keeps it only from the first request on. openform kept that name, and after its project was closed it asked Codex to go on with a session that Codex had never kept. Codex 0.167.0 and 0.180.0 both refuse that, and so does Claude Code in its own words. OpenCode, Antigravity and Grok keep such a session.

Now openform opens a new session in that case and says that the agent remembers nothing of before. A message to a session that has ended starts it again and is sent when it is ready. The tests `a_session_that_nobody_used_can_be_gone_on_with` and `a_session_cut_off_in_its_first_turn_can_be_gone_on_with` do that with the real programs, Codex 0.167.0 among them, with made-up keys and a stand-in for the AI.

## Not tested

- The repair with a real account, and by hand on Windows.
- How Codex 0.180.0 says that a real ChatGPT plan is in use. If it says so in another way than openform expects, no session opens, and nothing is paid.
- Whether Codex tells openform at once when its sign-in changes in another window.

## Sources

Read on 27 December 2026: [Codex, how to install](https://github.com/openai/codex#readme), [Codex, plans and credits](https://learn.chatgpt.com/docs/pricing), [OpenCode, its models](https://opencode.ai/docs/zen/), [OpenCode, how to install](https://opencode.ai/docs/). The sizes of Codex, OpenCode and ripgrep are from the files themselves.
