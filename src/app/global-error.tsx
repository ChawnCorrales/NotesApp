"use client";

/**
 * The last resort, for when the root layout itself throws.
 *
 * `error.tsx` wraps the page but not the layout above it, so a failure in the
 * layout would still blank the screen. This catches that.
 *
 * It replaces the whole document, which means it gets none of `globals.css`
 * and none of the fonts — Next renders it outside the root layout by design.
 * Everything here is therefore inline and self-contained, with the palette
 * written out literally so the page still looks like this app rather than
 * flipping to a white browser default. It deliberately imports nothing from
 * `src/`: if the layout could not render, this page should not depend on
 * anything that the layout depends on.
 */

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1.25rem",
          padding: "1.5rem",
          textAlign: "center",
          background: "#0c0a08",
          color: "#ded3bd",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <title>NotesApp — something went wrong</title>

        <h1 style={{ fontSize: "1.125rem", fontWeight: 500, margin: 0 }}>
          NotesApp could not start.
        </h1>
        <p style={{ maxWidth: "34rem", fontSize: "0.875rem", margin: 0, opacity: 0.8 }}>
          Your campaign is stored in this browser and this error did not touch
          it. Reloading will try again from the same, intact data.
        </p>

        <button
          type="button"
          onClick={() => retry()}
          style={{
            border: "1px solid #3d3325",
            borderRadius: "0.25rem",
            background: "#1b170f",
            color: "#ded3bd",
            padding: "0.25rem 0.75rem",
            fontSize: "0.875rem",
            cursor: "pointer",
          }}
        >
          Try again
        </button>

        <p style={{ fontSize: "0.75rem", opacity: 0.55, margin: 0, maxWidth: "34rem", wordBreak: "break-word" }}>
          {error.message || "No message."}
          {error.digest ? ` (digest: ${error.digest})` : ""}
        </p>
      </body>
    </html>
  );
}
