import { createRoot } from 'react-dom/client'
import { SalusBrand } from '../../src/salus-ui'
import sampleReceipt from './assets/physio.png?inline'

createRoot(document.getElementById('root')!).render(
  <main className="app receipt-app">
    <header className="receipt-header"><SalusBrand/><a href="/inbox/setup">Exit test setup</a></header>
    <div className="receipt-heading">
      <h1>Test receipts</h1>
      <a className="primary flow-button" href="/inbox/claim-demo">Try a test receipt</a>
    </div>
    <section className="receipt-panel">
      <h2>Sample receipt</h2>
      <details className="receipt-options" open={new URLSearchParams(location.search).get('receipt') === 'physio'}>
        <summary>View receipt</summary>
        <img className="sample-receipt-image" src={sampleReceipt} alt="Sample physiotherapy receipt"/>
      </details>
    </section>
  </main>,
)
