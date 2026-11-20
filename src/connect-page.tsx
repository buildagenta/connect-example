// SPDX-FileCopyrightText: 2026-present Agenta <hello@buildagenta.com>
//
// SPDX-License-Identifier: Apache-2.0

/**
 * The page the Connect button opens.
 *
 * By the time it loads, `moveTokenToCookie` has taken the token out of the URL
 * into a cookie only your server reads. The page makes sure the visitor is signed
 * in to your product, asks your server who the token names, and only then offers
 * to redeem it at your own `/connect`. Everything it renders is one of five
 * states, because those are the only five things that can happen and each one
 * needs a person to be told something different.
 *
 * Unstyled by design: drop it into your own layout and give it your own
 * components. What matters is the states and the order they happen in.
 */

import { useEffect, useRef, useState } from "react";
import type { LinkDescription } from "./connect.js";

/**
 * Where the visitor is.
 *
 * `ready` offers the button once the preview has named the account, and `failed`
 * offers it again if Connect itself failed; a preview that failed has nothing to
 * retry against. The other three all end the same way: go back to the chat app.
 */
export type ConnectStatus = "ready" | "connected" | "invalid" | "used" | "failed";

interface StatusContent {
    title: string;
    detail: string;
}

const APP_NAMES: Record<LinkDescription["surface"], string> = {
    slack: "Slack",
    teams: "Teams",
    copilot: "Copilot",
};

/** What to call the chat app when nothing has said which one it is. */
const ANY_APP = "Slack, Teams, or Copilot";

/**
 * What to call the chat app the visitor came from.
 * @param surface The preview's `surface`, or Agenta's `?platform=` before the preview has answered.
 * @returns "Slack", "Teams", or "Copilot", or all three when it is not one of them.
 */
export function appName(surface: string | undefined): string {
    // Compared one by one rather than looked up, so "?platform=constructor"
    // names all three apps, not a function from the object's prototype.
    return surface === "slack" || surface === "teams" || surface === "copilot"
        ? APP_NAMES[surface]
        : ANY_APP;
}

/**
 * What to say in each terminal state.
 * @param status Where the visitor ended up.
 * @param platform The chat app they came from.
 * @returns The heading and explanation, or undefined while there is still a button.
 */
export function statusContent(status: ConnectStatus, platform: string): StatusContent | undefined {
    if (status === "connected") {
        return {
            title: "Account connected",
            detail: `Return to ${platform} and send a message to the agent`,
        };
    }
    if (status === "invalid") {
        return {
            title: "This link has expired",
            detail: `Return to ${platform} and ask the agent for a new link`,
        };
    }
    if (status === "used") {
        return {
            title: "This link has already been used",
            detail: `Return to ${platform} and ask the agent for a new link if you still need one`,
        };
    }
    return undefined;
}

/**
 * Names the chat account a link would bind to, as specifically as Agenta can.
 *
 * Show this next to who the visitor is signed in as. Someone who was sent a
 * link they did not ask for is reading the only line on the page that can tell
 * them so.
 * @param description What your server got back from Agenta.
 * @returns A phrase such as "Slack (@alice in Acme Corp)" or "Teams (Alice Smith)".
 */
export function identityLabel(description: LinkDescription): string {
    const { surface, platformUserName, workspaceName } = description;
    // As each app shows a person: Slack as "@" and their display name, Teams and
    // Copilot as the name alone.
    const who =
        platformUserName && (surface === "slack" ? `@${platformUserName}` : platformUserName);
    const inside = [who, workspaceName && `in ${workspaceName}`].filter(Boolean).join(" ");
    const app = APP_NAMES[surface];
    return inside ? `${app} (${inside})` : app;
}

export interface ConnectPageProps {
    /**
     * The `?platform=` query parameter Agenta sends alongside the token. Only names
     * the app in messages shown before the preview has answered: anyone can edit a
     * URL, so who is being connected comes from the preview alone.
     */
    platform?: string;
    /** Whether your own session is loading. */
    loading: boolean;
    /** Whether the visitor is signed in to your product. */
    isAuthenticated: boolean;
    /** Starts your sign-in flow, returning the visitor to this URL afterwards. */
    signIn: (returnTo: string) => Promise<void>;
    /** Who they are in your product, shown beside the account they are linking. */
    accountName?: string;
}

/** Links the signed-in visitor's account to the chat identity that sent them here. */
export function ConnectPage({
    platform,
    loading,
    isAuthenticated,
    signIn,
    accountName,
}: ConnectPageProps) {
    const [status, setStatus] = useState<ConnectStatus>("ready");
    const [submitting, setSubmitting] = useState(false);
    const [description, setDescription] = useState<LinkDescription>();
    const signInStarted = useRef(false);

    // Every visitor sees a different link's page, which has no business in a
    // search index.
    useEffect(() => {
        const robots = document.createElement("meta");
        robots.name = "robots";
        robots.content = "noindex,nofollow";
        document.head.append(robots);
        return () => robots.remove();
    }, []);

    // Sign-in happens on arrival rather than behind the button: the visitor came
    // here to connect, and being asked to click twice explains nothing.
    useEffect(() => {
        if (status !== "ready" || loading || isAuthenticated) return;
        if (signInStarted.current) return;
        signInStarted.current = true;
        // Back to this same page, `platform` included, so the messages that come
        // before the preview still name the app. The token waits in its cookie.
        const returnTo = platform ? `/connect?${new URLSearchParams({ platform })}` : "/connect";
        signIn(returnTo).catch(() => setStatus("failed"));
    }, [isAuthenticated, loading, platform, signIn, status]);

    // The button is not offered until this answers, so nobody clicks Connect
    // without having been told what they are connecting.
    useEffect(() => {
        if (!isAuthenticated) return;
        let live = true;
        void (async () => {
            try {
                const response = await fetch("/connect/preview", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: "{}",
                });
                if (!live) return;
                if (response.ok) setDescription((await response.json()) as LinkDescription);
                else if (response.status === 400) setStatus("invalid");
                else setStatus("failed");
            } catch {
                // Not a reason to offer the button anyway: without the account's
                // name there is nothing for the visitor to check.
                if (live) setStatus("failed");
            }
        })();
        return () => {
            live = false;
        };
    }, [isAuthenticated]);

    const connect = async (): Promise<void> => {
        if (submitting) return;
        setSubmitting(true);
        try {
            // JSON, though the token is in its cookie: a form cannot send it, which
            // is what stops another page redeeming the link as whoever is signed in.
            const response = await fetch("/connect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{}",
            });
            if (response.ok) setStatus("connected");
            else if (response.status === 400) setStatus("invalid");
            else if (response.status === 409) setStatus("used");
            else setStatus("failed");
        } catch {
            setStatus("failed");
        } finally {
            setSubmitting(false);
        }
    };

    const app = appName(description?.surface ?? platform);
    const content = statusContent(status, app);
    if (content) {
        return (
            <main>
                <h1>{content.title}</h1>
                <p>{content.detail}</p>
            </main>
        );
    }

    if (loading || !isAuthenticated) {
        return (
            <main>
                <h1>Connect your account</h1>
                {status === "failed" ? (
                    <p>We could not sign you in. Please try again.</p>
                ) : (
                    <p>Signing you in…</p>
                )}
            </main>
        );
    }

    if (!description) {
        return (
            <main>
                <h1>Connect your account</h1>
                {status === "failed" ? (
                    <p>We could not check this connection. Please try again.</p>
                ) : (
                    <p>Checking this connection…</p>
                )}
            </main>
        );
    }

    return (
        <main>
            <h1>Connect your account</h1>
            <p>
                Connect your account{accountName ? ` (${accountName})` : ""} to{" "}
                {identityLabel(description)}
            </p>
            {status === "failed" && <p>We could not connect the account. Please try again.</p>}
            <button type="button" onClick={() => void connect()} disabled={submitting}>
                {submitting ? "Connecting…" : "Connect"}
            </button>
        </main>
    );
}
