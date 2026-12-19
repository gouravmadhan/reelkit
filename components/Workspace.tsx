"use client";

import { useState } from "react";
import Downloader from "@/components/Downloader";
import SnapchatExtractor from "@/components/SnapchatExtractor";
import SourceExtractor from "@/components/SourceExtractor";

type Mode = "link" | "source" | "snapchat";

export default function Workspace() {
  const [mode, setMode] = useState<Mode>("link");
  const [link, setLink] = useState("");

  const tab = (id: Mode, label: string) => (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={mode === id}
      aria-controls={`panel-${id}`}
      onClick={() => setMode(id)}
      className={`rounded-lg px-4 py-2 text-sm font-semibold ${
        mode === id ? "bg-accent text-canvas" : "text-muted hover:text-ink"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div>
      <div role="tablist" aria-label="Fetch method" className="inline-flex gap-1 rounded-xl border border-line bg-paper p-1">
        {tab("link", "Paste link")}
        {tab("source", "Paste page source")}
        {tab("snapchat", "Snapchat")}
      </div>

      <div className="mt-4">
        <div role="tabpanel" id="panel-link" aria-labelledby="tab-link" hidden={mode !== "link"}>
          <Downloader url={link} onUrlChange={setLink} onUseSource={() => setMode("source")} />
        </div>
        <div role="tabpanel" id="panel-source" aria-labelledby="tab-source" hidden={mode !== "source"}>
          <SourceExtractor link={link} onLinkChange={setLink} />
        </div>
        <div role="tabpanel" id="panel-snapchat" aria-labelledby="tab-snapchat" hidden={mode !== "snapchat"}>
          <SnapchatExtractor />
        </div>
      </div>
    </div>
  );
}
