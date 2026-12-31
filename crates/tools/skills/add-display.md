# Adding a display

1. Look in `known_parts` first. `character-screen`, `ssd1306` and `st7789` already run; a module with one of these chips is that model.
2. Otherwise read the controller's datasheet and write the part record.
3. Read the `behaviour` skill. Take the commands that the usual library sends, with `i2cWrite` or `spiWrite`, keep the picture, and give it back from `read()` as `characters` or `pixels`. There is no colour picture for new parts. Say with `part.unsure` which commands you leave out.
4. Test the address, turning on, and a few bytes that give a known picture or text, as the datasheet lays them out.
