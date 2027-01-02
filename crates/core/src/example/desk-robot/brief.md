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

1. Build it with the **Guide** under Build. Plug the Uno and the XIAO board into the computer by USB.
2. Make the XIAO a webcam, once: flash Espressif's [usb_webcam example](https://components.espressif.com/components/espressif/usb_device_uvc/examples/usb_webcam) onto it with ESP-IDF, with the camera pins in **The camera** below. In an ESP-IDF terminal: `idf.py create-project-from-example "espressif/usb_device_uvc=*:usb_webcam"`, then in its folder `idf.py set-target esp32s3`, `idf.py menuconfig` (**USB WebCam config**, **Camera Pin Configuration**, **Custom Camera Pinout**) and `idf.py build flash`. If the board is not found, hold its BOOT button while you plug it in. This has not been tried on a real board.
3. Open `app/index.html` in Chrome or Edge. Press **Connect** for the Uno and **Turn on camera**, and pick the robot's camera.
4. With no API key, the robot gives random test replies, so you can try it straight away. For real replies, press **Add your Claude API key** above **Talk** and paste a key from console.anthropic.com (it goes in the box under **Brain**), or choose a local model. The key stays in that browser. It is not saved in the project.
5. Press **Talk**, or the button on the robot.

In openform's own preview there is no microphone, so you type. With **Simulated board**, **Turn on camera** shows a simulated camera: a pretend room that moves as the robot's head does.

The microphone and speaker are the computer's. The robot cannot think or talk without the computer.

## The camera

A XIAO ESP32-S3 Sense board runs the small OV2640 camera on a ribbon above the screen. Nothing is wired from it to the Uno. Its camera pins, for the webcam program: XCLK 10, SIOD 40, SIOC 39, Y9 48, Y8 11, Y7 12, Y6 14, Y5 16, Y4 18, Y3 17, Y2 15, VSYNC 38, HREF 47, PCLK 13. PWDN and RESET are not used.

The screen takes 3.3 to 5 V. If it does not answer on the Uno's 5 V I2C lines, put a level shifter between them.

## How it is powered

The Uno takes its power from its USB socket. The four AA cells in the base power the two servos.

This is an example that came with openform.
