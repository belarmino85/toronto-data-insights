import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { notFound } from "next/navigation";

import { I18nProvider } from "@/components/i18n";
import { LANGS, LOCALE, isLang, langPath, tr } from "@/lib/i18n";

import "../globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  const l = isLang(lang) ? lang : "pt";
  return {
    title: "Toronto Data Insights",
    description: tr(l, "Cruzamento de dados abertos de Toronto com um analista de IA."),
    alternates: { languages: Object.fromEntries(LANGS.map((x) => [LOCALE[x], langPath(x)])) },
  };
}

// Tema escuro por padrão; a escolha salva no navegador é aplicada antes da primeira pintura
// (node_modules/next/dist/docs/app/guides/preventing-flash-before-hydration.md, seção Themes).
const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("tdi-tema")==="claro")document.documentElement.classList.remove("dark")}catch(e){}})()`;

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return (
    <html
      lang={LOCALE[lang]}
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col font-sans">
        <I18nProvider lang={lang}>{children}</I18nProvider>
      </body>
    </html>
  );
}
