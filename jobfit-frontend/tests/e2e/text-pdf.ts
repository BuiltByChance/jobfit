// A small, locally generated fixture. No personal resume or network dependency.
export function textPdf(content: string) {
  const stream = 'BT /F1 13 Tf 50 730 Td (' + content + ') Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n',
    table = 'xref\n0 6\n0000000000 65535 f \n'
  objects.forEach((o, i) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += i + 1 + ' 0 obj\n' + o + '\nendobj\n'
  })
  return Buffer.from(
    pdf + table + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n',
    'ascii',
  )
}
