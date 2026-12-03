const PDFDocument = require('pdfkit');

const fmt = (n) => (Math.round(n * 100) / 100).toFixed(2);

function bulletinPdf(res, { school, student, className, term, year, subjects, general }) {
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(18).text(school.name, { align: 'center' });
  doc.fontSize(14).text(`Bulletin scolaire — ${term ? `Trimestre ${term}` : 'Année complète'} — ${year}`, { align: 'center' });
  doc.moveDown();
  doc.fontSize(12).text(`Élève : ${student.firstName} ${student.lastName}`);
  doc.text(`Classe : ${className || '—'}`);
  doc.moveDown();

  const y0 = doc.y;
  doc.font('Helvetica-Bold');
  doc.text('Matière', 50, y0).text('Coef.', 300, y0).text('Moyenne /20', 380, y0);
  doc.font('Helvetica').moveTo(50, y0 + 16).lineTo(545, y0 + 16).stroke();
  let y = y0 + 24;
  for (const s of subjects) {
    doc.text(s.name, 50, y).text(String(s.coefficient), 300, y).text(s.average == null ? '—' : fmt(s.average), 380, y);
    y += 20;
  }
  doc.moveTo(50, y).lineTo(545, y).stroke();
  doc.font('Helvetica-Bold').text('Moyenne générale', 50, y + 8).text(general == null ? '—' : fmt(general) + ' / 20', 380, y + 8);
  doc.end();
}

function receiptPdf(res, { school, student, payment, balance }) {
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(18).text(school.name, { align: 'center' });
  doc.fontSize(14).text(`Reçu de paiement n° ${payment.receiptNo}`, { align: 'center' });
  doc.moveDown(2).fontSize(12);
  doc.text(`Élève : ${student.firstName} ${student.lastName}`);
  doc.text(`Date : ${new Date(payment.paidAt).toLocaleDateString('fr-FR')}`);
  doc.text(`Mode de paiement : ${{ CASH: 'Espèces', TRANSFER: 'Virement', MOBILE: 'Mobile money' }[payment.method] || payment.method}`);
  doc.text(`Année scolaire : ${payment.anneeScolaire}`);
  doc.moveDown();
  doc.font('Helvetica-Bold').text(`Montant payé : ${fmt(payment.amount)}`);
  doc.font('Helvetica').text(`Solde restant : ${fmt(balance)}`);
  if (payment.note) doc.moveDown().text(`Note : ${payment.note}`);
  doc.end();
}

module.exports = { bulletinPdf, receiptPdf, fmt };
