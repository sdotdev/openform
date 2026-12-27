import { useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  const [count, setCount] = useState(0);
  return (
    <button className="smoke-button" onClick={() => setCount(count + 1)}>
      openform-smoke-marker {count}
    </button>
  );
}

createRoot(document.getElementById("root")).render(<App />);
