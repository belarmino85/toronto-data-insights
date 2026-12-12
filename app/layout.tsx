import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Toronto Data Insights",
  description: "Cruzamento de dados abertos de Toronto com um analista de IA.",
};

// Tema escuro por padrão; a escolha salva no navegador é aplicada antes da primeira pintura
// (node_modules/next/dist/docs/app/guides/preventing-flash-before-hydration.md, seção Themes).
const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("tdi-tema")==="claro")document.documentElement.classList.remove("dark")}catch(e){}})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
