/**
 * Overflow decision for MarqueeText: scroll only when the measured single-line
 * width exceeds the container, the container has laid out, and the system does
 * not request reduced motion. The 1px tolerance keeps sub-pixel rounding from
 * starting a marquee for text that actually fits.
 */
export function shouldMarquee(
    containerWidth: number,
    textWidth: number,
    reduceMotion: boolean,
): boolean {
    return (
        !reduceMotion && containerWidth > 0 && textWidth > containerWidth + 1
    );
}
