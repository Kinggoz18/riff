import type { RecastSent } from "@riff/core";

const secs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const STATE: Record<"pass" | "review" | "stop", string> = { pass: "passed", review: "needs your review", stop: "below the minimum" };

/** A Recast take's own record: who became whom, the words sent for each piece, and every shot's score. */
export function RecastSentPanel({ sent }: { sent: RecastSent | null | undefined }) {
  if (!sent || (!sent.pairing.length && !sent.pieces.some(piece => piece.words || piece.check))) return null;
  return (
    <details className="kit-take-sent" data-recast-sent="">
      <summary className="label cursor-pointer">What was sent</summary>
      {sent.pairing.length ? <div className="mt-3 grid gap-2">
        <p className="label field-label">Who became whom</p>
        <ul className="grid gap-1" data-recast-pairing="">{sent.pairing.map(line => <li key={line}>{line}</li>)}</ul>
        <p className="field-note">If this is not who you meant, cancel the take, change the order of your cast and start again.</p>
      </div> : null}
      {sent.pieces.filter(piece => piece.words || piece.check).map(piece => (
        <section key={piece.piece} className="mt-4 grid gap-2" data-recast-sent-piece={piece.piece}>
          <p className="label field-label">Piece {piece.piece} of {piece.of} <span className="text-muted">· {secs(piece.fromSec)} to {secs(piece.toSec)} s{piece.pictures ? ` · ${piece.pictures} ${piece.pictures === 1 ? "picture" : "pictures"}` : ""}</span></p>
          {piece.check ? (
            <ul className="grid gap-1" data-recast-shot-checks="">
              {(piece.check.shots.length ? piece.check.shots : [{ fromSec: 0, toSec: piece.toSec - piece.fromSec, score: piece.check.score, state: piece.check.state }]).map((shot, index, all) => (
                <li key={index}>{all.length > 1 ? `Shot ${index + 1} of ${all.length}` : "The piece"} ({secs(shot.fromSec)} to {secs(shot.toSec)} s): {shot.score === null ? "could not be checked" : `${shot.score}/100, ${STATE[shot.state]}`}</li>
              ))}
            </ul>
          ) : piece.words ? <p className="field-note">Not checked yet.</p> : null}
          {piece.words ? <p className="harness-diff whitespace-pre-wrap break-words font-mono text-xs" data-recast-sent-words="">{piece.words}</p> : null}
        </section>
      ))}
    </details>
  );
}
