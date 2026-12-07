import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  OnDestroy,
  signal,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { collection, getDocs, query, where, writeBatch } from 'firebase/firestore';
import { FireConfig } from '../../../firebase/config';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

/** ID del video de YouTube de la canción ("Aleluya" · Miel San Marcos). */
const SONG_VIDEO_ID = 'Ccuqe7dIo-M';
/** Segundo donde empieza el fragmento (2:37). */
const SONG_START = 157;
/** Segundo donde termina el fragmento (3:23). */
const SONG_END = 203;
/** Perímetro del anillo de progreso (2π · r, con r = 26). */
const RING_LENGTH = 163.4;

@Component({
  selector: 'app-home',
  imports: [],
  templateUrl: './home.html',
  styleUrl: './home.scss',
  // GSAP y YouTube insertan nodos sin los atributos de Angular; con estilos
  // encapsulados no se les aplicaría el CSS. Todo va bajo `.home` en el SCSS.
  encapsulation: ViewEncapsulation.None,
})
export class Home implements OnDestroy {
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly ytHost = viewChild.required<ElementRef<HTMLElement>>('ytHost');

  /** Enlace a la canción completa. */
  readonly songUrl = `https://music.youtube.com/watch?v=${SONG_VIDEO_ID}`;
  /** `true` mientras el fragmento está sonando (o cargando). */
  readonly playing = signal(false);
  /** Avance del fragmento, de 0 a 1. */
  private readonly progress = signal(0);
  readonly ringOffset = computed(() => RING_LENGTH * (1 - this.progress()));

  private animations?: gsap.Context;
  private ytPlayer?: any;
  private ytTimer?: ReturnType<typeof setInterval>;

  constructor() {
    // Solo en el navegador: la página se prerenderiza y allí no existe `window`.
    afterNextRender(() => {
      this.initAnimations();
      this.loadYouTube();
    });
  }

  ngOnDestroy(): void {
    clearInterval(this.ytTimer);
    this.ytPlayer?.destroy?.();
    this.animations?.revert();
  }

  /** Desplaza suavemente a la sección "Filosofía" sin cambiar la URL. */
  scrollToAbout(event: Event): void {
    event.preventDefault();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('sobre-mi')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
  }

  /** Reproduce o pausa el fragmento de la canción. */
  toggleSong(): void {
    const yt = this.ytPlayer;
    // `playVideo` solo existe cuando el reproductor terminó de cargar.
    if (!yt?.playVideo) return;

    if (this.playing()) {
      yt.pauseVideo();
      return;
    }

    const time = yt.getCurrentTime();
    if (time < SONG_START || time >= SONG_END) yt.seekTo(SONG_START, true);
    // Se muestra el video de inmediato, sin esperar a que YouTube confirme.
    this.playing.set(true);
    yt.playVideo();
  }

  /** Animaciones de entrada y de scroll. Se omiten si el usuario pidió menos movimiento. */
  private initAnimations(): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    this.animations = gsap.context(() => {
      gsap.from('.hero-in', { y: 40, opacity: 0, duration: 1.1, ease: 'power3.out', stagger: 0.12 });
      gsap.from('.player', { y: 80, opacity: 0, duration: 1, ease: 'power3.out', delay: 1 });

      // Resplandores del fondo: se desplazan con el scroll de toda la página.
      gsap.to('.glow-a', { yPercent: 60, xPercent: 25, scrollTrigger: { scrub: 1 } });
      gsap.to('.glow-b', { yPercent: -70, xPercent: -20, scrollTrigger: { scrub: 1 } });

      // "Sin límites": se parte en letras para que entren una por una.
      const title = this.host.nativeElement.querySelector<HTMLElement>('.manifesto-title')!;
      title.replaceChildren(
        ...[...title.textContent!.trim()].map((char) => {
          if (char === ' ') return document.createTextNode(' ');
          const span = document.createElement('span');
          span.textContent = char;
          return span;
        }),
      );
      gsap.from(title.children, {
        yPercent: 90, opacity: 0, rotate: 6, ease: 'power3.out', stagger: 0.05, duration: 0.9,
        scrollTrigger: { trigger: title, start: 'top 80%' },
      });

      // Párrafos: cada palabra se ilumina según avanza el scroll.
      this.host.nativeElement.querySelectorAll<HTMLElement>('.split').forEach((paragraph) => {
        const words = paragraph.textContent!.trim().split(/\s+/).map((word) => {
          const span = document.createElement('span');
          span.className = 'w';
          span.textContent = word;
          return span;
        });
        paragraph.replaceChildren(...words.flatMap((span, i) => (i ? [' ', span] : [span])));
        gsap.fromTo(words, { opacity: 0.18 }, {
          opacity: 1, stagger: 0.1, ease: 'none',
          scrollTrigger: { trigger: paragraph, start: 'top 85%', end: 'top 35%', scrub: true },
        });
      });

      gsap.utils.toArray<HTMLElement>('.reveal').forEach((el) => {
        gsap.from(el, {
          y: 50, opacity: 0, duration: 1, ease: 'power3.out',
          scrollTrigger: { trigger: el, start: 'top 88%' },
        });
      });
    }, this.host.nativeElement);
  }

  /** Carga la API de YouTube (una sola vez) y crea el reproductor. */
  private loadYouTube(): void {
    const w = window as any;
    if (w.YT?.Player) {
      this.createPlayer();
      return;
    }

    w.onYouTubeIframeAPIReady = () => this.createPlayer();
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.append(script);
    }
  }

  private createPlayer(): void {
    const YT = (window as any).YT;

    this.ytPlayer = new YT.Player(this.ytHost().nativeElement, {
      videoId: SONG_VIDEO_ID,
      width: '100%',
      height: '100%',
      playerVars: { start: SONG_START, playsinline: 1, rel: 0 },
      events: {
        onStateChange: (event: { data: number }) => {
          // "Cargando" cuenta como sonando para que el video no parpadee al iniciar.
          const on = event.data === YT.PlayerState.PLAYING || event.data === YT.PlayerState.BUFFERING;
          this.playing.set(on);
          clearInterval(this.ytTimer);
          if (on) this.ytTimer = setInterval(() => this.trackProgress(), 250);
        },
      },
    });
  }

  /** Actualiza el anillo y detiene la canción al llegar al final del fragmento. */
  private trackProgress(): void {
    const yt = this.ytPlayer;
    const time = yt.getCurrentTime();
    this.progress.set(Math.max(0, Math.min(1, (time - SONG_START) / (SONG_END - SONG_START))));

    if (time >= SONG_END) {
      yt.pauseVideo();
      yt.seekTo(SONG_START, true);
      this.progress.set(0);
    }
  }

  // async cleanViews() {
  //   const viewsRef = collection(FireConfig.Firestore, `/views`);
  //   const q = query(viewsRef, where('ip.ip', '==', '24.242.224.195'));
  //   const snap = await getDocs(q);
  //   const b = writeBatch(FireConfig.Firestore);

  //   for (const doc of snap.docs) {
  //     b.delete(doc.ref);
  //   }

  //   await b.commit();
  //   alert('Finalizado exitosamente!');
  // }

  // ngOnInit() {
  //   this.cleanViews();
  // }
}
