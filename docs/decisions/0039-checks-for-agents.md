# 0039: The checks that an agent can ask for

28 December 2026. Package 2.9, the part that runs in the window.

## Decided

- **An agent gets the answers of the tabs, and no others.** Three questions: `wiring`, `shape` and `fit`. They use the same code as "Wiring", "Parts" and "Check fit", so the agent and the user are never told two things.
- **By the agent's own records.** An agent works in a copy of the project, so what is on screen can lack its changes. The question brings the records of that copy.
- **New code can be tried before it is saved.** `shape` takes the code of a part and says whether it makes a shape, how big it is, and where it stands around its own zero point. `fit` takes new code for parts of the product and compares it with the others.
- **It writes nothing.** What was only tried is said to be only tried.
- **`not_checked` goes with every answer,** also when the answer is a problem. An answer never says "correct", "safe" or that something fits.
- **A question is read as hostile.** So is the code of a part, which runs in the box of 0018. All the code of one question has 3 minutes together.
- **A worker of its own.** A question never waits for what the user does, nor holds it up. It ends 20 seconds after the last question, because the engine never gives memory back.
- **Answers are short:** at most about 50,000 letters in a list. The largest overlaps come first, and what was left out is counted.

## Limits

- The window has to be open. How a question gets there and back is part of 0035.
- Code that an agent changed in a file, and that openform has not made into a shape yet, is not in `fit` unless the agent gives it. The answer says so.
- The app takes the memory of a second CAD engine while a question runs next to the user's own work.

## Not chosen

- **Checking what is on screen.** It is simpler, and would call an agent's old work good.
- **The same checks once more in Rust.** Two sets of rules drift apart, and the CAD engine is not there.
