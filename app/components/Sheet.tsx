/** The four marks a sheet is cut along, round the view, and what is on it. */
export function Crops({ no, children }: { no: string; children: React.ReactNode }) {
  return <div className="crops"><i /><i /><i /><i /><p className="label"><b>{no}</b>{children}</p></div>;
}

/** The title block along the bottom edge, as on a drawing: what this sheet is, how it was made, and when. */
export function TitleBlock({ of, sheet }: { of: [name: string, value: string][]; sheet: string }) {
  return (
    <footer><dl className="titleblock">
      {of.map(([name, value]) => <div key={name}><dt>{name}</dt><dd title={value}>{value}</dd></div>)}
      <div><dt>Drawn</dt><dd suppressHydrationWarning>{new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>
      <div className="no"><dt>Sheet</dt><dd>{sheet}</dd></div>
    </dl></footer>
  );
}
