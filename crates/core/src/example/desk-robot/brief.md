# AI desk robot

A desk robot you can talk to. Press its button, say something, and it looks at you with its camera, thinks, answers out loud and moves its head and eyes with what it says.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as new eyes, a dance or a different head.

## How it works

Three things happen each time you talk to it.

1. **It hears you.** The browser on your computer turns your speech into text. In Chrome and Edge that is done by Google's or Microsoft's servers. You can type instead.
2. **It thinks.** The page sends your words, its personality and one picture from its camera to a model: Claude, with your own API key, or a model that runs on your computer, such as one in Ollama. Claude charges for what you send. The page counts the tokens.
3. **It talks.** The computer's own voice says the answer, free, while the head and eyes act it out.

## Set it up

1. Build it with the **Guide** under Build. Plug the Uno and the camera into the computer by USB.
2. Open `app/index.html` in Chrome or Edge. Press **Connect** for the Uno and **Turn on camera**, and pick the robot's camera.
3. Under **Brain**, paste an API key from console.anthropic.com, or choose a local model. The key stays in that browser. It is not saved in the project.
4. Press **Talk**, or the button on the robot.

openform's own preview window does not allow the camera or microphone, so there you can only type, with **Simulated board**.

The microphone and speaker are the computer's. The robot cannot think or talk without the computer.

## How it is powered

The Uno takes its power from its USB socket. The four AA cells in the base power the two servos.

This is an example that came with openform.
