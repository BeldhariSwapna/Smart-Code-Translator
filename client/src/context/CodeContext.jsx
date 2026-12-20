import { createContext, useContext, useState } from "react";

const CodeContext = createContext(null);

export function CodeProvider({ children }) {
  const [ctx, setCtx] = useState({ code: "", language: "" });
  return (
    <CodeContext.Provider value={{ ...ctx, setCodeContext: setCtx }}>
      {children}
    </CodeContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- context hook lives with its provider by design
export const useCodeContext = () => useContext(CodeContext);
