export function serverFooter(content: Element) {
    const footer = content.querySelector(':scope > footer');
    if (!footer) throw new Error('The page footer is missing, so the page stays as server HTML.');
    return <footer className={footer.className} dangerouslySetInnerHTML={{ __html: footer.innerHTML }} />;
}
