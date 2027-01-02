/**
 * The pretend room that a simulated camera sees: things at fixed directions, so that
 * turning or tipping the camera moves them in the picture. `yaw` and `pitch` are in
 * degrees, left and up. It uses nothing from outside itself, because the preview
 * sends its text to the page.
 */
export function drawRoom(ctx, width, height, yaw, pitch) {
  const px = width / 60;
  const x = (az) => width / 2 - (((((az - yaw) % 360) + 540) % 360) - 180) * px;
  const y = (el) => height / 2 - (el - pitch) * px;
  const box = (az, el, w, h, colour) => {
    ctx.fillStyle = colour;
    ctx.fillRect(x(az) - (w * px) / 2, y(el) - (h * px) / 2, w * px, h * px);
  };
  const disc = (az, el, r, colour) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x(az), y(el), r * px, 0, 2 * Math.PI);
    ctx.fill();
  };
  // Wall above, desk below.
  ctx.fillStyle = "#d9d2c3";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#8a6a48";
  ctx.fillRect(0, y(-12), width, Math.max(0, height - y(-12)));
  // Stripes on the wall, every 15 degrees.
  for (let az = -180; az < 180; az += 15) box(az, 24, 0.4, 72, "#c9c0ad");
  // A window with the sky in it, ahead and to the left.
  box(28, 10, 22, 22, "#f4f1ea");
  box(28, 10, 20, 20, "#8fc3ea");
  disc(33, 15, 2.5, "#ffd76a");
  box(28, 10, 0.8, 20, "#f4f1ea");
  // A door to the right.
  box(-42, 6, 16, 36, "#6f8f7a");
  disc(-48, 4, 1, "#e8c15a");
  // A picture straight ahead.
  box(-2, 14, 14, 10, "#3b3b40");
  box(-2, 14, 12, 8, "#e9a07a");
  disc(-4, 15, 2, "#f6e3b4");
  // A plant and a mug on the desk, and behind, a lamp and a shelf.
  box(15, -11, 5, 6, "#b5603c");
  disc(15, -5, 4, "#4f8a4a");
  box(-17, -12, 4, 5, "#3d6fd1");
  box(110, 0, 1, 30, "#33343a");
  disc(110, 16, 6, "#ffd27a");
  box(-130, 8, 36, 2, "#6b4f35");
  box(180, 12, 20, 20, "#7a5fa0");
  ctx.fillStyle = "#1c1c1f";
  ctx.font = `${Math.round(height / 18)}px sans-serif`;
  ctx.fillText("Simulated camera", height / 30, height - height / 30);
}
