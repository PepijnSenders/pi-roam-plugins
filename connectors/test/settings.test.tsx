// The page on page stand-ins: Settings → Slack and Gmail, and the form of an agent's ask. An owner sees the redirect
// address and the scopes to register, saves a client (the secret is masked, sent once and gone from the page), picks
// the access (asked first while signed in) and the place, signs in through Auth's form and signs out; another Admin
// reads the state alone; each reason a sign-in ended is said in words, in German too. The ask shows every argument
// whole and as plain text, and answers with Allow once or Decline.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Pi } from "@earendil-works/p4/v1";
import type { AttemptId } from "@earendil-works/p4/v1/auth";
import { Project } from "@earendil-works/p4/v1/coding";
import { McpServerKind } from "@earendil-works/p4/v1/mcp";
import { ids } from "@earendil-works/p4/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/p4/v1/testing/page";
import { componentOf, useThing } from "@earendil-works/p4/v1/web";
import { SignInForm, type SignInFormProps } from "@earendil-works/p4/v1/web/auth";
import { waitFor } from "@testing-library/dom";
import { ActionForm } from "../action-form.tsx";
import { ConnectorsKind, type ServiceState } from "../contract.ts";
import { ConnectorsSettings } from "../settings.tsx";
import connectorsWeb from "../web.tsx";

const pi = ids.workspace("pi");
const shop = ids.workspace("shop");
const settings = ids.thing("connectors", ConnectorsKind);
const REDIRECT = "https://pi.example.com/x/pi.auth/callback";
const SECRET = "the-secret-of-the-app";

/** A service nobody set up, `over` changed. */
const service = (over: Partial<ServiceState> = {}): ServiceState => ({
	clientId: "",
	access: "read",
	place: null,
	signIn: { kind: "notSetUp" },
	...over,
});

const SIGNED_IN = service({
	clientId: "app-1",
	place: shop,
	signIn: { kind: "signedIn", who: "ann, acme", partial: false },
});

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** Auth's sign-in form, faked: its press starts through the thing and hands the finished attempt over. */
function FakeSignIn({ flow, label, forThing, onDone }: SignInFormProps) {
	return (
		<button
			data-fake-sign-in={flow}
			onClick={() => void forThing?.start("browser", context).then((attempt) => onDone(attempt))}
			type="button"
		>
			{label}
		</button>
	);
}

/** The part, held as its host holds it. */
function Part() {
	const hold = useThing(ConnectorsKind, pi, settings, []);
	const route = { value: undefined, inner: [], go: () => {}, replace: () => {} };
	return hold.kind === "ready" ? (
		<ConnectorsSettings held={hold.held} kept={null} readOnly={false} route={route} thing={settings} workspace={pi} />
	) : null;
}

/** One call of the page's. */
type Call = { readonly method: string; readonly args: unknown };

/** The page with Slack standing as `slack`, for an owner or another Admin: its calls, and Slack's state to change. */
async function open(slack: ServiceState, { owner = true, language = "en" } = {}) {
	const calls: Call[] = [];
	const services = standInValue({ slack, gmail: service() });
	const said =
		<T,>(method: string, answer: T) =>
		async (args: unknown) => {
			calls.push({ method, args });
			return answer;
		};
	page = await pageStandIns(
		{
			as: { person: ids.person("ann"), name: "Ann", owner },
			language,
			builtIns: ["things"],
			workspaceKinds: [Project],
			tree: {
				workspace: pi,
				kind: Pi.name,
				name: "Pi",
				role: "admin",
				makes: [McpServerKind.name],
				things: [{ thing: settings, kind: ConnectorsKind.name, name: "Slack and Gmail", ticks: ["manage"] }],
				children: [
					{ workspace: shop, kind: Project.name, name: "Shop", role: "admin", makes: [McpServerKind.name] },
				],
			},
			components: [componentOf(SignInForm, FakeSignIn)],
			facets: [{ name: "atlas.connectors", facet: connectorsWeb }],
			serve: [
				standIn(ConnectorsKind, ({ self }) => ({
					services: () => services.watch(self),
					redirectAddresses: said("redirectAddresses", { slack: REDIRECT, gmail: null }),
					setClient: said("setClient", null),
					removeClient: said("removeClient", null),
					setAccess: said("setAccess", null),
					setPlace: said("setPlace", null),
					startSignIn: said("startSignIn", "a1" as AttemptId),
					signIn: said("signIn", null),
					signOut: said("signOut", { revoked: false }),
				})),
			],
		},
		context,
	);
	page.render(<Part />);
	await find("slack", "[data-connector-state]");
	const writes = () => calls.filter(({ method }) => method !== "redirectAddresses");
	return { writes, slack: (next: ServiceState) => services.set({ slack: next, gmail: service() }), user: page.user };
}

/** The element `selector` names in a service's block, once it shows. */
function find(of: string, selector: string): Promise<HTMLElement> {
	return waitFor(() => {
		const found = document.querySelector<HTMLElement>(`[data-connector="${of}"] ${selector}`);
		assert.ok(found !== null, `${selector} shows`);
		return found;
	});
}

describe("Settings → Slack and Gmail", () => {
	it("takes an owner through the setup, and keeps no secret on the page", async () => {
		const { writes, slack, user } = await open(service());
		const redirect = await find("slack", "[data-connector-redirect]");
		await waitFor(() => assert.match(redirect.textContent ?? "", new RegExp(REDIRECT.replaceAll(".", "\\."))));
		assert.match((await find("gmail", "[data-connector-redirect]")).textContent ?? "", /https address/);
		assert.equal(document.querySelector("[data-connector-sign-in]"), null, "no sign-in before a client");
		assert.ok(page!.screen.getAllByRole("button", { name: "Copy: Scopes" }).length === 2);
		page!.screen.getByRole("button", { name: "Copy: Redirect address" });
		await user.type(await find("slack", "input[data-connector-client-id]"), "app-1");
		const secret = (await find("slack", "input[data-connector-client-secret]")) as HTMLInputElement;
		assert.equal(secret.type, "password");
		await user.type(secret, SECRET);
		await user.click(page!.screen.getAllByText("Save")[0]!);
		await waitFor(() =>
			assert.deepEqual(writes(), [
				{ method: "setClient", args: { service: "slack", clientId: "app-1", clientSecret: SECRET } },
			]),
		);
		slack(service({ clientId: "app-1", signIn: { kind: "signedOut", ended: null } }));
		await find("slack", "[data-connector-replace]");
		assert.ok(![...document.querySelectorAll("input")].some((input) => input.value.includes(SECRET)));
		assert.ok(!document.body.innerHTML.includes(SECRET));
		await user.click(await find("slack", "[data-fake-sign-in]"));
		await waitFor(() =>
			assert.deepEqual(writes().slice(1), [
				{ method: "startSignIn", args: { service: "slack" } },
				{ method: "signIn", args: { service: "slack", attempt: "a1" } },
			]),
		);
		assert.deepEqual(page!.errors, []);
	});

	it("asks before a new access while signed in, and offers drafts for Gmail alone", async () => {
		const { writes, user } = await open(SIGNED_IN);
		const p = page!;
		assert.match((await find("slack", "[data-connector-state]")).textContent ?? "", /Signed in as ann, acme/);
		await user.click(await find("slack", "[data-connector-access]"));
		await user.click(await p.screen.findByText("Read and write"));
		await p.screen.findByText("Change what agents may do?");
		assert.deepEqual(writes(), [], "asked first");
		await user.click(await p.screen.findByRole("button", { name: "Change" }));
		await waitFor(() =>
			assert.deepEqual(writes(), [{ method: "setAccess", args: { service: "slack", access: "write" } }]),
		);
		assert.equal(p.screen.queryByText("Read, and create drafts"), null);
		await user.click(await find("gmail", "[data-connector-access]"));
		await user.click(await p.screen.findByText("Read, and create drafts"));
		await waitFor(() =>
			assert.deepEqual(writes().at(-1), { method: "setAccess", args: { service: "gmail", access: "drafts" } }),
		);
		assert.deepEqual(p.errors, []);
	});

	it("offers the places an MCP server can be made in, with none chosen before", async () => {
		const { writes, user } = await open(service());
		const p = page!;
		const place = await find("slack", "[data-connector-place]");
		assert.match(place.textContent ?? "", /Choose a place/);
		await user.click(place);
		await user.click(await p.screen.findByText("Shop", undefined, { timeout: 5000 }));
		await waitFor(() =>
			assert.deepEqual(writes(), [{ method: "setPlace", args: { service: "slack", place: shop } }]),
		);
	});

	it("signs out after a question, and says when the service didn't confirm", async () => {
		const { writes, user } = await open(SIGNED_IN);
		await user.click(await page!.screen.findByText("Sign out"));
		await page!.screen.findByText("Sign out of Slack?");
		await user.click(await page!.screen.findByRole("button", { name: "Sign out" }));
		await find("slack", "[data-connector-not-revoked]");
		assert.deepEqual(writes(), [{ method: "signOut", args: { service: "slack" } }]);
	});

	it("shows another Admin the state alone", async () => {
		await open(SIGNED_IN, { owner: false });
		await page!.screen.findByText("Only an owner of this Pi sets up Slack and Gmail.");
		assert.equal(document.querySelectorAll("button, input").length, 0);
	});

	it("says why a sign-in ended, in the person's language", async () => {
		const ended = (why: "refused" | "access" | "client" | "lost" | "excess", code = "") =>
			service({ clientId: "app-1", signIn: { kind: "signedOut", ended: { why, code } } });
		const { slack } = await open(ended("refused", "invalid_grant"), { language: "de" });
		const said = async (words: RegExp) => {
			await waitFor(async () =>
				assert.match((await find("slack", "[data-connector-why]")).textContent ?? "", words),
			);
		};
		await said(/Slack hat die Anmeldung beendet \(invalid_grant\)/);
		slack(ended("access"));
		await said(/anderen Zugriff/);
		slack(ended("client"));
		await said(/anderen Client/);
		slack(ended("lost"));
		await said(/nicht lesbar/);
		slack(ended("excess"));
		await said(/mehr Rechte/);
	});
});

describe("an agent's ask", () => {
	it("shows every argument whole, as plain text, and takes one answer", async () => {
		const answers: string[] = [];
		const text = `**Hello**\n<b>all</b> ${"long ".repeat(2000)}end`;
		page = await pageStandIns(
			{ builtIns: ["things"], facets: [{ name: "atlas.connectors", facet: connectorsWeb }] },
			context,
		);
		page.render(
			<ActionForm
				answer={async () => void answers.push("allow")}
				asker="Agent"
				canAnswer
				compact
				decline={async () => void answers.push("decline")}
				draft={undefined}
				failed={false}
				input={{
					service: "gmail",
					tool: "mcp__gmail__send_message",
					fields: [
						{ name: "to", value: '["ben@acme.example"]' },
						{ name: "body", value: text },
					],
				}}
				mine={null}
				openSheet={() => {}}
				pending={false}
				place="Shop"
				progress={{ answered: 0, declined: 0, of: 1 }}
				refreshing={false}
				request={"r1" as never}
				setDraft={() => {}}
				status="open"
				why=""
				workspace={pi}
			/>,
		);
		await page.screen.findByText("body");
		const values = [...document.querySelectorAll("dd")].map((each) => each.textContent);
		assert.deepEqual(values, ['["ben@acme.example"]', text]);
		assert.equal(document.querySelector("dd b"), null);
		await page.user.click(await page.screen.findByText("Allow once"));
		await page.user.click(await page.screen.findByText("Decline"));
		assert.deepEqual(answers, ["allow", "decline"]);
		assert.deepEqual(page.errors, []);
	});
});
