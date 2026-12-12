export function PageSkeleton({ variant = "list" }: { variant?: "list" | "form" }) {
  return (
    <div className="ld" aria-busy="true" aria-live="polite">
      <div className="ld-head">
        <i className="ce-skel" style={{ width: 220, height: 26 }} />
        <i className="ce-skel" style={{ width: "min(420px, 70%)" }} />
      </div>
      {variant === "list" && (
        <div className="ld-stats">
          {[0, 1, 2].map((key) => (
            <div className="ld-box" key={key}>
              <i className="ce-skel" style={{ width: "40%" }} />
              <i className="ce-skel" style={{ width: "28%", height: 26 }} />
            </div>
          ))}
        </div>
      )}
      {[0, 1].map((key) => (
        <div className="ld-box" key={key}>
          <i className="ce-skel" style={{ width: 160, height: 16 }} />
          {[0, 1, 2].map((row) => (
            <div className="ld-row" key={row}>
              <i className="ce-skel" style={{ width: "34%" }} />
              <i className="ce-skel" style={{ width: "62%", height: 14 }} />
              <i className="ce-skel" style={{ width: "22%" }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function BoardSkeleton() {
  return (
    <div className="ld ld-board" aria-busy="true" aria-live="polite">
      <div className="ld-stats ld-stats-6">
        {[0, 1, 2, 3, 4, 5].map((key) => (
          <div className="ld-box" key={key}>
            <i className="ce-skel" style={{ width: "55%" }} />
            <i className="ce-skel" style={{ width: "30%", height: 26 }} />
          </div>
        ))}
      </div>
      {[0, 1, 2].map((lane) => (
        <div className="ld-lane" key={lane}>
          {[0, 1, 2, 3].map((cell) => (
            <div className="ld-box" key={cell}>
              <i className="ce-skel" style={{ width: "50%", height: 14 }} />
              <i className="ce-skel" style={{ width: "85%" }} />
              <i className="ce-skel" style={{ width: "65%" }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}