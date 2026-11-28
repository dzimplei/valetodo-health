import { createRoot } from 'react-dom/client'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Heading } from '@astryxdesign/core/Text'
import { SalusBrand, SalusTheme } from '../../src/salus-ui'
import sampleReceipt from './assets/physio.png?inline'

createRoot(document.getElementById('root')!).render(
  <SalusTheme><main className="app receipt-app">
    <header className="receipt-header"><SalusBrand/><a href="/inbox/setup">Exit test setup</a></header>
    <header className="receipt-heading">
      <Heading level={1}>Test receipts</Heading>
      <Button label="Try a test receipt" variant="primary" size="lg" href="/inbox/claim-demo"/>
    </header>
    <Card className="receipt-panel">
      <Heading level={2}>Sample receipt</Heading>
      <details className="receipt-options" open={new URLSearchParams(location.search).get('receipt') === 'physio'}>
        <summary>View receipt</summary>
        <img className="sample-receipt-image" src={sampleReceipt} alt="Sample physiotherapy receipt"/>
      </details>
    </Card>
  </main></SalusTheme>,
)
