export function listAllNotices(): void {
    for (const carousel of document.querySelectorAll<HTMLElement>('[data-notice-carousel="static"]')) {
        carousel.dataset.noticeCarousel = 'list';
    }
}
