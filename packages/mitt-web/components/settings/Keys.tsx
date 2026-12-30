"use client";

import { useState, type FormEvent } from "react";
import type { ConfigChange, ProviderView } from "@/lib/types";
import { KeyNote, Problem } from "./parts";

export type ProviderChange = Omit<NonNullable<ConfigChange["provider"]>, "id">;

/** A provider's key. */
export function KeyForm({ provider, busy, onSave }: { provider: ProviderView; busy: boolean; onSave: (change: ProviderChange) => void }) {
  const [missing, setMissing] = useState<string>();
  const pair = provider.keyField === "accessKeyId";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    if (pair) {
      if (!field("accessKeyId") || !field("secretAccessKey")) return setMissing("Both the access key id and the secret are needed.");
      onSave({ accessKeyId: field("accessKeyId"), secretAccessKey: field("secretAccessKey"), ...(field("region") ? { region: field("region") } : {}) });
    } else {
      if (!field("apiKey")) return setMissing("Paste the key first.");
      onSave({ apiKey: field("apiKey") });
    }
  };
  return (
    <form className="form" onSubmit={submit} autoComplete="off">
      {pair ? (
        <>
          <label className="field">
            <span>Access key id</span>
            <input name="accessKeyId" type="password" data-autofocus spellCheck={false} />
          </label>
          <label className="field">
            <span>Secret access key</span>
            <input name="secretAccessKey" type="password" spellCheck={false} />
          </label>
          <label className="field">
            <span>Region</span>
            <input name="region" placeholder={provider.region ?? "us-east-1"} spellCheck={false} />
          </label>
        </>
      ) : (
        <label className="field">
          <span>API key</span>
          <input name="apiKey" type="password" data-autofocus spellCheck={false} />
        </label>
      )}
      <KeyNote>It goes to your config file, readable only by you. This page can&apos;t read it back.</KeyNote>
      <Problem>{missing}</Problem>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save key"}
        </button>
      </div>
    </form>
  );
}

/** Where a provider is reached. */
export function EndpointForm({ provider, busy, onSave }: { provider: ProviderView; busy: boolean; onSave: (change: ProviderChange) => void }) {
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ baseURL: String(new FormData(event.currentTarget).get("baseURL") ?? "").trim() || null });
      }}
    >
      <label className="field">
        <span>Address</span>
        <input name="baseURL" type="url" data-autofocus defaultValue={provider.baseURL ?? ""} placeholder={provider.defaultBaseURL ?? "https://…/v1"} spellCheck={false} />
      </label>
      <p className="form-note">Left empty, it is the provider&apos;s own.</p>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save address"}
        </button>
      </div>
    </form>
  );
}
