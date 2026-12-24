import { useEffect, useRef } from 'react';
import { Swiper, SwiperSlide } from 'swiper/react';
import type { Swiper as SwiperInstance } from 'swiper';
import 'swiper/css';
import { Photo } from './Photo';
import type { Product } from './drafts';

interface Props {
  product: Product;
  token: string;
  current: number;
  select: (index: number) => void;
  expand?: () => void;
}

export function PhotoSlider({ product, token, current, select, expand }: Props) {
  const slider = useRef<SwiperInstance | null>(null);
  const speed = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;

  useEffect(() => {
    const instance = slider.current;
    if (instance && !instance.destroyed && instance.activeIndex !== current) instance.slideTo(current, speed);
  }, [current, speed]);

  return <Swiper className="sf-slider" initialSlide={current} rewind speed={speed} spaceBetween={12}
    onSwiper={swiper => { slider.current = swiper; }}
    onSlideChange={swiper => select(swiper.activeIndex)}>
    {product.photos.map((photo, index) => <SwiperSlide key={photo.uploadId} aria-hidden={current !== index}>
      {Math.abs(current - index) <= 1 && <Photo eager frame={photo} token={token}
        alt={`${product.name || product.sku} · фото ${index + 1}`} />}
      {expand && <button type="button" aria-label="На весь екран" tabIndex={index === current ? 0 : -1} onClick={expand} />}
    </SwiperSlide>)}
  </Swiper>;
}
