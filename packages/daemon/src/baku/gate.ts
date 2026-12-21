import type { BakuTrust } from "@yume/protocol";
import type { Located } from "./page-script.ts";

/** Actions with effects outside the browser that cannot be taken back. */
export const CONSEQUENCES = ["buy", "send", "publish", "delete", "sign"] as const;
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

export function readLabel(label: string): Consequence | null {
  const text = label.replace(/\s+/g, " ").trim();
  if (!text || text.length > 80 || COOKIES.test(text)) return null;
  return LABELS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

/**
 * What acting on this element would do. `declared`: what the Baku said. `enter`: Enter is pressed in
 * the element instead of a click on it.
 */
export function consequenceOf(target: Located | null, declared: Consequence | undefined, enter = false): Consequence | null {
  if (declared === "buy") return "buy";
  const form = target?.form ?? null;
  const submits = target !== null && (enter ? Boolean(form) && target.editable !== "multi" : target.submits);
  const label = target === null ? "" : enter ? (form?.submitLabel ?? "") : target.label;

  if (submits && form?.card) return "buy";
  // A search box never commits to anything, whatever the page calls its button.
  if (submits && form?.search && !form.text) return declared ?? null;
  const read = readLabel(label);
  if (read === "buy") return "buy";
  if (declared) return declared;
  if (read && !(read === "send" && form?.password)) return read;
  // Enter in a chat box sends; a form with a free text goes to somebody.
  if (enter && target?.editable === "multi") return "send";
  if (submits && form?.text && form.method !== "get" && !form.password) return "send";
  return null;
}

/** Whether the user is asked first. Money always is. */
export const mustAsk = (trust: BakuTrust, what: Consequence | null) => what !== null && (what === "buy" || trust === "careful");
