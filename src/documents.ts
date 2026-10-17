export async function resumeBlob(text: string) {
  const { Document, Packer, Paragraph, TextRun } = await import('docx');
  const doc = new Document({
    creator: 'Fieldwork',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [
      {
        properties: { page: { margin: { top: 720, bottom: 720, left: 900, right: 900 } } },
        children: text
          .split('\n')
          .map(
            (line, i) =>
              new Paragraph({
                spacing: { after: 100 },
                children: [
                  new TextRun({
                    text: line,
                    bold: i === 0 || /^[A-Z][A-Z\s]{3,}$/.test(line),
                    size: i === 0 ? 32 : 22,
                  }),
                ],
              }),
          ),
      },
    ],
  });
  return Packer.toBlob(doc);
}
export async function attachment(text: string) {
  const bytes = new Uint8Array(await (await resumeBlob(text)).arrayBuffer());
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return { base64: btoa(binary), name: 'Resume.docx' };
}
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
