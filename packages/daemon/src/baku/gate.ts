import type { BakuTrust } from "@yume/protocol";
import type { Control } from "./page-script.ts";

/** Actions with effects outside the browser that cannot be taken back, the most serious first. */
export const CONSEQUENCES = ["buy", "delete", "sign", "publish", "send"] as const;
export type Consequence = (typeof CONSEQUENCES)[number];

/**
 * Button labels, in the languages of the app. The Baku also says itself what a click will do
 * (`consequence`), which covers other languages: either one is enough to ask.
 * A word that is also a common noun ("order history") only counts at the start of a short label.
 */
const LABELS: [Consequence, RegExp][] = [
  [
    "buy",
    /\b(buy (it )?now|purchase|pay( now)?|place (your |my )?order|(confirm|complete|submit)( (your|my|the))? (order|purchase|payment|booking)|book now|checkout and pay|donate|subscribe and pay|start (my |your )?(free )?trial|bid now|place bid)\b|^(buy|order|book|reserve)( now)?$/i,
  ],
  [
    "buy",
    /\b(payer|acheter( maintenant)?|passer (la |ma |votre )?commande|(valider|confirmer|finaliser) (la |ma |votre |le |mon )?(commande|achat|paiement|réservation)|procéder au paiement|commander et payer|faire un don|enchérir)\b|^(commander|réserver)( maintenant)?$/i,
  ],
  ["buy", /\b(jetzt (kaufen|bezahlen|bestellen|buchen)|zahlungspflichtig bestellen|(kostenpflichtig|verbindlich) (bestellen|buchen)|kauf abschließen|bestellung (aufgeben|abschließen)|spenden)\b|^(kaufen|bezahlen|bestellen|buchen)$/i],
  ["buy", /\b(comprar( ahora| ya)?|pagar( ahora)?|realizar (el )?pedido|(confirmar|finalizar|tramitar) (la |el |mi )?(compra|pedido|pago|reserva)|donar|pujar)\b|^(reservar|pedir)( ahora)?$/i],
  ["send", /^(send|reply|reply all|forward|submit|send (message|email|now|invite|invitation|request)|apply( now)?|submit (application|request|form))$/i],
  ["send", /^(envoyer|répondre|répondre à tous|transférer|soumettre|postuler|envoyer (le |un |ma |mon |la )?(message|e-?mail|demande|candidature|invitation))$/i],
  ["send", /^(senden|absenden|antworten|allen antworten|weiterleiten|einreichen|abschicken|(nachricht|anfrage|bewerbung) (senden|abschicken)|jetzt bewerben)$/i],
  ["send", /^(enviar|responder|responder a todos|reenviar|enviar (mensaje|correo|solicitud|invitación))$/i],
  ["publish", /^(post|publish|tweet|comment|share( now)?|go live|post (comment|review|reply|now)|publish (now|changes)|submit review|follow|repost)$/i],
  ["publish", /^(publier|poster|commenter|partager|mettre en ligne|publier (un |le |mon )?(avis|commentaire|post)|suivre)$/i],
  ["publish", /^(posten|veröffentlichen|kommentieren|teilen|bewertung abgeben|folgen)$/i],
  ["publish", /^(publicar|comentar|compartir|publicar (comentario|reseña)|seguir)$/i],
  ["delete", /\b(delete|remove (account|all|permanently)|erase|cancel (order|subscription|booking|membership|plan|account)|close account|deactivate|unsubscribe|empty trash)\b/i],
  ["delete", /\b(supprimer( définitivement)?|effacer|annuler (la |ma |l'|mon |votre )?(commande|abonnement|réservation|compte)|résilier|fermer (le |mon )?compte|se désabonner|se désinscrire|vider la corbeille)\b/i],
  ["delete", /\b(löschen|(abo|abonnement|bestellung|buchung|konto) (kündigen|stornieren|schließen)|kündigen|stornieren|abmelden vom newsletter|papierkorb leeren)\b/i],
  ["delete", /\b(eliminar|borrar|cancelar (el |la |mi )?(pedido|suscripción|reserva|cuenta)|cerrar (la |mi )?cuenta|darse de baja|vaciar papelera)\b/i],
  ["sign", /\b(i agree|agree and (continue|sign)|accept (the )?(terms|offer|contract)|sign (document|contract|here|now)|e-?sign)\b/i],
  ["sign", /\b(j'accepte|accepter (les |l'|le )?(conditions|offre|contrat)|signer( le (document|contrat))?|lu et approuvé)\b/i],
  ["sign", /\b(ich stimme zu|(bedingungen|agb|vertrag|angebot) (akzeptieren|annehmen|zustimmen)|unterschreiben|unterzeichnen)\b/i],
  ["sign", /\b(acepto|aceptar (los |las |el |la )?(términos|condiciones|oferta|contrato)|firmar)\b/i],
];

/** Cookie banners say "agree" and "accept" all day: they are not contracts. */
const COOKIES = /cookie|consent/i;

/** Fields that write to somebody, by their name: a chat often has no form around its box. */
const WRITES_TO_SOMEBODY = /\b(message|reply|comment|chat|répon(dre|se)|commenta(ire|r|rio)|écrire|nachricht|antwort(en)?|kommentar|mensaje|respuesta|responder)\b/i;

/** The words of a button, without its shortcut nor its arrows: "Send (Ctrl-Enter)", "Buy now →". */
const wordsOf = (label: string) =>
  label
    .replace(/\p{Cf}/gu, "")
    .replace(/\s*\((ctrl|cmd|alt|shift|enter|⌘|⌥|⇧|↵)[^)]*\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

export function readLabel(label: string): Consequence | null {
  const text = wordsOf(label);
  const found = LABELS.filter(([, pattern]) => pattern.test(text)).map(([what]) => what);
  return worst(COOKIES.test(text) ? found.filter((what) => what !== "sign") : found);
}

export const worst = (found: (Consequence | null | undefined)[]) => CONSEQUENCES.find((what) => found.includes(what)) ?? null;

/** What saying yes to the page's own question would do. */
export const consequenceOfAnswer = (question: string, declared: Consequence | undefined) => worst([declared, readLabel(question)]);

/** The title of an article, the card of a product: it only opens a page. */
const isPassage = ({ role, label }: Control) => (role === "link" || role === "clickable") && label.length > 80;

/**
 * What acting on this element would do: the most serious of what the Baku said (`declared`) and what
 * the page shows. `enter`: Enter is pressed in the element instead of a click on it.
 */
export function consequenceOf(target: Control | null, declared: Consequence | undefined, enter = false): Consequence | null {
  if (!target) return declared ?? null;
  const { form } = target;
  const submits = enter ? form !== null && target.editable !== "multi" : target.submits;
  if (submits && form?.card) return "buy";
  const read = enter ? readLabel(form?.submitLabel ?? "") : isPassage(target) ? null : readLabel(target.label);
  // A search box or a sign-in never writes to anybody, whatever the page calls its button.
  const harmless = Boolean(submits && form && ((form.search && !form.text) || form.password));
  if (read && !(read === "send" && harmless)) return worst([declared, read]);
  // Enter in a chat box sends; a form with a free text goes to somebody.
  const writes = enter && (target.editable === "multi" || (!form && WRITES_TO_SOMEBODY.test(target.label)));
  const posts = submits && form?.text && form.method !== "get" && !harmless;
  return worst([declared, writes || posts ? "send" : null]);
}

/** Fields without a text: Space changes them, Enter sends their form. */
const FIELDS = /^(checkbox|radio|range|color|file|date|datetime-local|month|time|week)$/;

/** Whether a key is a click on the control that has the focus. */
export const clicksWith = ({ editable, type }: Control, key: string) => !editable && (key === " " || (key === "Enter" && !FIELDS.test(type)));

/** Whether the user is asked first. Money always is. */
export const mustAsk = (trust: BakuTrust, what: Consequence | null) => what !== null && (what === "buy" || trust === "careful");
