"use client";

import { useEffect, useState } from "react";
import type { AlertSettingsDto, AlertSettingsUpdate } from "@/contracts/api";
import { api } from "@/client/api";
import { currentPushSubscription, disablePush, enablePush, pushSupported } from "@/client/push";
import "./alerts.css";
import { Button, Disclosure, EmptyState, InfoTip, Section } from "./kit";

// Where server alerts and the 08:45 brief go (issue #35): your own Telegram
// bot (token and chat id stored on the server, encrypted, never sent back to
// the browser) and web push to the browsers that turn it on. Plus the
// automatic plan alerts. Private to this install: Tradex never sends anyone
// else your alerts or signals.

type Busy = null | "save" | "test" | "push";

export function AlertSettingsPanel() {
  const [settings, setSettings] = useState<AlertSettingsDto | null>(null);
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [thisDevice, setThisDevice] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .alertSettings()
      .then((value) => {
        if (cancelled) return;
        setSettings(value);
        setChatId(value.telegram.chatId ?? "");
      })
      .catch((error: Error) => !cancelled && setMessage({ text: error.message, bad: true }));
    void currentPushSubscription()
      .then((subscription) => !cancelled && setThisDevice(Boolean(subscription)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (update: AlertSettingsUpdate, done?: string) => {
    setBusy("save");
    try {
      const next = await api.updateAlertSettings(update);
      setSettings(next);
      setChatId(next.telegram.chatId ?? "");
      setToken("");
      setMessage(done ? { text: done, bad: false } : null);
    } catch (error) {
      setMessage({ text: (error as Error).message, bad: true });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      const result = await api.testAlert("telegram");
      const telegram = result.results.telegram ?? "not sent";
      setMessage(telegram === "sent" ? { text: "Test message sent: check Telegram.", bad: false } : { text: telegram, bad: true });
    } catch (error) {
      setMessage({ text: (error as Error).message, bad: true });
    } finally {
      setBusy(null);
    }
  };

  const togglePush = async () => {
    if (!settings?.push.publicKey) return;
    setBusy("push");
    try {
      const next = thisDevice ? await disablePush() : await enablePush(settings.push.publicKey);
      setSettings(next);
      setThisDevice(!thisDevice);
      setMessage({ text: thisDevice ? "Push is off in this browser." : "Push is on in this browser.", bad: false });
    } catch (error) {
      setMessage({ text: (error as Error).message, bad: true });
    } finally {
      setBusy(null);
    }
  };

  if (!settings) return <EmptyState compact kind={message ? "error" : "loading"} title={message ? "Delivery settings are unavailable" : "Loading alert delivery settings"} action={message ? <InfoTip label="Delivery settings error">{message.text}</InfoTip> : undefined} />;
  const telegram = settings.telegram;

  return (
    <section className="tx-side-sub tx-alert-settings" aria-label="Alert delivery">
      <Disclosure summary="Privacy and setup">
        <strong>Private to this install.</strong> Tradex never sends your alerts, plan or signals to anyone else.
        <Section title="Telegram setup" variant="plain">Create a bot with @BotFather, send /start, and enter its token and your chat id. The token stays encrypted on this server.</Section>
      </Disclosure>
      <Section title="Telegram" variant="plain">
      <label className="tx-alert-field">
        <span>Bot token {telegram.tokenHint && <span className="tx-dim">· saved {telegram.tokenHint}</span>}</span>
        <input
          className="tx-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={telegram.tokenHint ? "Leave empty to keep the saved token" : "123456789:AA…"}
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </label>
      {telegram.tokenUnreadable && <span className="tx-alert-error">The saved token can&rsquo;t be read (NEXTAUTH_SECRET changed): enter it again.</span>}
      <label className="tx-alert-field">
        <span>Chat id</span>
        <input className="tx-input" inputMode="numeric" spellCheck={false} placeholder="e.g. 123456789" value={chatId} onChange={(event) => setChatId(event.target.value)} />
      </label>
      <span className="tx-alert-buttons">
        <Button
          type="button"
          size="sm"
          disabled={busy !== null || (!token && chatId === (telegram.chatId ?? ""))}
          onClick={() => void save({ ...(token ? { telegramToken: token } : {}), telegramChatId: chatId }, "Saved.")}
        >
          Save
        </Button>
        <Button type="button" size="sm" disabled={busy !== null || !telegram.configured} onClick={() => void test()}>
          Send test message
        </Button>
        {telegram.tokenHint && (
          <Button type="button" size="sm" disabled={busy !== null} onClick={() => void save({ telegramToken: "", telegramChatId: "" }, "Telegram removed.")}>
            Remove
          </Button>
        )}
      </span>
      <Toggle label="Telegram delivery" checked={telegram.enabled} disabled={busy !== null || (!telegram.configured && !telegram.enabled)} onChange={(value) => void save({ telegramEnabled: value })} />

      </Section><Section title="Web push" variant="plain">
      {!settings.push.available ? (
        <EmptyState compact title="Push is not configured" action={<InfoTip label="Configure web push">Generate VAPID keys with node scripts/vapid-keys.mjs and add them to .env. See README.</InfoTip>} />
      ) : !pushSupported() ? (
        <EmptyState compact title="Push needs a supported browser" action={<InfoTip label="Push support">On iPhone or iPad, add Tradex to the Home Screen first.</InfoTip>} />
      ) : (
        <span className="tx-alert-buttons">
          <Button type="button" size="sm" disabled={busy !== null} onClick={() => void togglePush()}>
            {thisDevice ? "Disable push" : "Enable push"}
          </Button>
          <span className="tx-side-note">
            {settings.push.devices} browser{settings.push.devices === 1 ? "" : "s"} subscribed
          </span>
        </span>
      )}

      </Section><Section title="What to send" variant="plain">
      <Toggle label="Flow setups" checked={settings.flowAlerts} disabled={busy !== null} onChange={(value) => void save({ flowAlerts: value })} />
      <Toggle label="Plan entries" checked={settings.planAlerts} disabled={busy !== null} onChange={(value) => void save({ planAlerts: value })} />
      <Toggle label="Trade stops / targets" checked={settings.tradeAlerts} disabled={busy !== null} onChange={(value) => void save({ tradeAlerts: value })} />
      <Toggle label="Morning brief · 08:45 IST" checked={settings.brief} disabled={busy !== null} onChange={(value) => void save({ brief: value })} />

      </Section>
      {message && (
        <span className={message.bad ? "tx-alert-error" : "tx-alert-ok"} role="status">
          {message.text}
        </span>
      )}
    </section>
  );
}

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="tx-alert-toggle">
      <input type="checkbox" className="tx-check-input" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
