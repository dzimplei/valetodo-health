export const demoRevenuePortal=`<!doctype html><html lang="en-IE" data-astryx-theme="neutral" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sample Revenue</title></head><body>
<header><strong>Sample Revenue</strong><span>Sandbox · No filing with Revenue</span></header><main>
<h1 id="heading">Receipts Tracker</h1><button id="add" type="button">Add new receipt</button>
<form hidden id="expense"><label>Date expense paid<input type="date" name="date" required></label><label>Category<select name="category" required><option value="">Choose</option><option>Health</option></select></label>
<label>Subcategory<select name="subcategory" required><option value="">Choose</option><option>General</option></select></label><label>Amount paid by you<input type="number" step=".01" name="amount" min=".01" required></label>
<label>Refund received from a third party<select name="refundChoice" required><option value="">Choose</option><option>Yes</option><option>No</option></select></label>
<label>Refund due or received from third party<input type="number" step=".01" min="0" name="reimbursed" value="0" required></label><label>Upload receipt documents<input type="file" name="receipt" required></label><button>Add receipt</button></form>
<section id="review" hidden><h2>Receipt added successfully</h2><p id="expense-summary"></p><button type="button" id="file">Submit test tax credit</button></section>
<section id="done" hidden><h2>Test tax credit submitted</h2><p id="reference"></p></section></main>
<script>
const expense=document.querySelector('#expense'), add=document.querySelector('#add'), heading=document.querySelector('#heading');
const review=document.querySelector('#review');
add.onclick=()=>{expense.hidden=false;add.hidden=true;heading.textContent='Add receipt expense'};
expense.onsubmit=event=>{
  event.preventDefault();
  const {date,category,subcategory,amount,refundChoice,reimbursed,receipt}=expense.elements;
  const eligible=Number(amount.value)-Number(reimbursed.value);
  if(!date.value||category.value!=='Health'||subcategory.value!=='General'||!receipt.files.length||eligible<=0||refundChoice.value!==(Number(reimbursed.value)>0?'Yes':'No')) return;
  document.querySelector('#expense-summary').textContent='Qualifying expense: €'+eligible.toFixed(2)+' · Receipt: '+receipt.files[0].name;
  expense.hidden=true;review.hidden=false;heading.textContent='Health expense receipt';
};
document.querySelector('#file').onclick=()=>{
  const token=crypto.getRandomValues(new Uint32Array(1))[0].toString(16).toUpperCase();
  document.querySelector('#reference').textContent='Test reference: TAX-SAMPLE-'+token;
  review.hidden=true;document.querySelector('#done').hidden=false;heading.textContent='Revenue sandbox confirmation';
};
</script></body></html>`;
