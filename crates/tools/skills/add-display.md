# Adding a display

1. Look in `known_parts` first. `character-screen`, `ssd1306` and `st7789` already run; a module with one of these chips is that model.
2. Otherwise read the controller's datasheet and write the part record.
3. Read the `behaviour` skill. Take the commands that the usual library sends, with `i2cWrite` or `spiWrite`, keep the picture, and give it back from `read()` as `characters` or `pixels`. There is no colour picture for new parts. Say with `part.unsure` which commands you leave out.
4. Give the record the part of the screen that lights up, in mm from the datasheet, or the 3D model shows no picture on it: the settings `lit_width`, `lit_height`, and `lit_x` and `lit_y` for where its middle is in the shape, each `{ "kind": "measured", "value": <a quantity> }`. Draw the shape with the screen facing +z and the picture upright along +y, with nothing in front of the lit area. This holds for a library model too, such as a larger `ssd1306`.
5. Test the address, turning on, and a few bytes that give a known picture or text, as the datasheet lays them out.
