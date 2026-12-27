// SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// golge-rdp — Windows gölge oturumu (RDP Shadow) köprüsü. Bir gölge davetine (ext/windows/screen/shadow-davet.ps1'in
// RpcShadow2 ile ürettiği Remote Assistance XML'i) FreeRDP ile bağlanır ve görüntüyü yerel 127.0.0.1'de RFB (VNC) olarak
// sunar; böylece bugünkü yoldaki (cihazda x11vnc/UltraVNC → ssh -W → x11vnc -reflect) UltraVNC yerine Windows'un YERLEŞİK
// RDP'si kullanılır. Çoğaltmayı (çok izleyici) yine worker/ankamon/screen/shared_feed.py'deki x11vnc -reflect yapar; bu
// program cihaza TEK bağlantı açar. Yalnız açık oturumu izler/yönetir — giriş/kilit ekranında ve oturum yokken yedek
// UltraVNC yoludur (bkz. worker/ankamon/screen/rdp_shadow.py, ankamon-dev/hafiza/ankamon-ekran-rdp-golge.md).
//
// Bu program cihaza DOĞRUDAN gitmez: köprü, daveti SSH ile cihazdan alır ve RdpSa dinleyicisine bir SSH yerel-iletimi
// (ssh -L 127.0.0.1:<yerel>:<cihaz-LAN>:<rdpsa>) açıp --hedef 127.0.0.1:<yerel> verir. Bağlantı böylece SSH ile
// kimliklenmiş bir loopback üzerindedir; NLA kimliği cihazdaki Ankamon yönetici hesabıdır.
//
// FreeRDP Apache-2.0 (AGPL ile uyumlu), libvncserver GPL-2.0-or-later. Derleme Dockerfile'da (freerdp-libs + libvncserver).
//   cc -O2 -o golge-rdp golge-rdp.c $(pkg-config --cflags --libs freerdp3 freerdp-client3 winpr3 libvncserver)
//
// Argümanlar: --davet <dosya|-> (- = stdin; davet gizli sayılır, komut satırına konmaz)  --kul <yönetici>  --nla 0|1
//   --kontrol 0|1 (yönetme)  --hedef ip:port (ZORUNLU; davetteki IPv4 yerine SSH iletim ucu — IPv6'da FreeRDP ~134 sn asılır)
//   --vnc <port> (ZORUNLU; 127.0.0.1'de RFB)  --kod hepsi|rfx|nsc|gfx  --ilk-kare-sn N (ilk kare bu sürede gelmezse 3 ile çık).
// Parola ortam değişkeninde: RDP_PAROLA. Ayrıntılı günlük: GOLGE_LOG=1. Çıkış: 0 düzgün bitiş, 1 bağlantı kuramadı,
// 2 argüman/davet hatası, 3 bağlandı ama ilk kare gelmedi (köprü yedeğe düşer).
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>
#include <time.h>
#include <freerdp/freerdp.h>
#include <freerdp/gdi/gdi.h>
#include <freerdp/gdi/region.h>
#include <freerdp/graphics.h>
#include <freerdp/assistance.h>
#include <freerdp/client.h>
#include <freerdp/channels/channels.h>
#include <freerdp/input.h>
#include <freerdp/scancode.h>
#include <freerdp/error.h>
#include <winpr/synch.h>
#include <rfb/rfb.h>
#include <rfb/keysym.h>

typedef struct {
	rdpClientContext common;
	rfbScreenInfoPtr rfb;
	UINT64 kare;
	BOOL nla, kontrol, ilk;
	int vncPort;
} golge;

static double simdi(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static double T0;
static int ayrintili;
#define YAZ(...) do { if (ayrintili) { fprintf(stderr, "[golge-rdp %7.3f] ", simdi() - T0); fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); fflush(stderr); } } while (0)
#define BILDIR(...) do { fprintf(stderr, "[golge-rdp] "); fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); fflush(stderr); } while (0)
static volatile sig_atomic_t dur = 0;
static void sinyal(int s) { (void)s; dur = 1; }

static BOOL cizBasla(rdpContext* c) { c->gdi->primary->hdc->hwnd->invalid->null = TRUE; c->gdi->primary->hdc->hwnd->ninvalid = 0; return TRUE; }
static BOOL cizBitti(rdpContext* c) {
	golge* g = (golge*)c; HGDI_WND w = c->gdi->primary->hdc->hwnd;
	if (w->invalid->null || w->ninvalid < 1) return TRUE;
	g->kare++;
	if (!g->ilk) { g->ilk = TRUE; BILDIR("ILK KARE"); }
	for (int i = 0; i < w->ninvalid; i++) {
		int x = w->cinvalid[i].x, y = w->cinvalid[i].y, ww = w->cinvalid[i].w, hh = w->cinvalid[i].h;
		if (g->rfb) rfbMarkRectAsModified(g->rfb, x, y, x + ww, y + hh);
	}
	return TRUE;
}
static BOOL boyut(rdpContext* c) {
	golge* g = (golge*)c; UINT32 w = freerdp_settings_get_uint32(c->settings, FreeRDP_DesktopWidth), h = freerdp_settings_get_uint32(c->settings, FreeRDP_DesktopHeight);
	BILDIR("OLCU=%ux%u", w, h);
	if (!gdi_resize(c->gdi, w, h)) return FALSE;
	if (g->rfb) { rfbNewFramebuffer(g->rfb, (char*)c->gdi->primary_buffer, w, h, 8, 3, 4); g->rfb->paddedWidthInBytes = c->gdi->stride; g->rfb->serverFormat.redShift = 16; g->rfb->serverFormat.greenShift = 8; g->rfb->serverFormat.blueShift = 0; }
	return TRUE;
}

/* imleç: RDP'den gelen imleci RFB imlecine çevirir (tarayıcı kendi imlecini çizer; çoğaltıcı -nocursor) */
typedef struct { rdpPointer p; UINT32* px; } imlec;
static BOOL imNew(rdpContext* c, rdpPointer* p) {
	imlec* i = (imlec*)p; if (!p->width || !p->height) return TRUE;
	i->px = calloc((size_t)p->width * p->height, 4);
	return freerdp_image_copy_from_pointer_data((BYTE*)i->px, PIXEL_FORMAT_BGRA32, 0, 0, 0, p->width, p->height, p->xorMaskData, p->lengthXorMask, p->andMaskData, p->lengthAndMask, p->xorBpp, &c->gdi->palette);
}
static void imFree(rdpContext* c, rdpPointer* p) { (void)c; free(((imlec*)p)->px); }
static BOOL imSet(rdpContext* c, rdpPointer* p) {
	golge* g = (golge*)c; imlec* i = (imlec*)p; if (!g->rfb || !i->px) return TRUE;
	int w = p->width, h = p->height, bpl = (w + 7) / 8;
	rfbCursorPtr cu = calloc(1, sizeof *cu); cu->width = w; cu->height = h; cu->xhot = p->xPos; cu->yhot = p->yPos; cu->cleanup = cu->cleanupRichSource = cu->cleanupMask = cu->cleanupSource = TRUE;
	cu->richSource = calloc((size_t)w * h, 4); cu->mask = calloc((size_t)bpl * h, 1); cu->source = calloc((size_t)bpl * h, 1);
	for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { UINT32 v = i->px[y * w + x]; ((UINT32*)cu->richSource)[y * w + x] = v & 0xffffff; if ((v >> 24) > 96) cu->mask[y * bpl + x / 8] |= 0x80 >> (x % 8); }
	rfbSetCursor(g->rfb, cu); return TRUE;
}
static BOOL imBos(rdpContext* c) { golge* g = (golge*)c; if (g->rfb) rfbSetCursor(g->rfb, NULL); return TRUE; }
static BOOL imVars(rdpContext* c) { (void)c; return TRUE; }
static BOOL imKonum(rdpContext* c, UINT32 x, UINT32 y) { golge* g = (golge*)c; if (g->rfb) { g->rfb->cursorX = x; g->rfb->cursorY = y; rfbMarkRectAsModified(g->rfb, x > 32 ? x - 32 : 0, y > 32 ? y - 32 : 0, x + 32, y + 32); } return TRUE; }

/* girdi: RFB (tarayıcı) → RDP. Yalnız kontrol kipinde bağlanır. */
static void tus(rfbBool bas, rfbKeySym k, rfbClientPtr cl) {
	golge* g = cl->screen->screenData; rdpInput* in = g->common.context.input; UINT32 sc = 0;
	switch (k) {
		case XK_Return: sc = RDP_SCANCODE_RETURN; break; case XK_BackSpace: sc = RDP_SCANCODE_BACKSPACE; break; case XK_Tab: sc = RDP_SCANCODE_TAB; break;
		case XK_Escape: sc = RDP_SCANCODE_ESCAPE; break; case XK_Shift_L: sc = RDP_SCANCODE_LSHIFT; break; case XK_Shift_R: sc = RDP_SCANCODE_RSHIFT; break;
		case XK_Control_L: sc = RDP_SCANCODE_LCONTROL; break; case XK_Control_R: sc = RDP_SCANCODE_RCONTROL; break; case XK_Alt_L: sc = RDP_SCANCODE_LMENU; break; case XK_Alt_R: sc = RDP_SCANCODE_RMENU; break;
		case XK_Super_L: sc = RDP_SCANCODE_LWIN; break; case XK_Super_R: sc = RDP_SCANCODE_RWIN; break; case XK_Delete: sc = RDP_SCANCODE_DELETE; break; case XK_Insert: sc = RDP_SCANCODE_INSERT; break;
		case XK_Up: sc = RDP_SCANCODE_UP; break; case XK_Down: sc = RDP_SCANCODE_DOWN; break; case XK_Left: sc = RDP_SCANCODE_LEFT; break; case XK_Right: sc = RDP_SCANCODE_RIGHT; break;
		case XK_Home: sc = RDP_SCANCODE_HOME; break; case XK_End: sc = RDP_SCANCODE_END; break; case XK_Prior: sc = RDP_SCANCODE_PRIOR; break; case XK_Next: sc = RDP_SCANCODE_NEXT; break;
		case XK_F1: sc = RDP_SCANCODE_F1; break; case XK_F2: sc = RDP_SCANCODE_F2; break; case XK_F3: sc = RDP_SCANCODE_F3; break; case XK_F4: sc = RDP_SCANCODE_F4; break;
		case XK_F5: sc = RDP_SCANCODE_F5; break; case XK_F6: sc = RDP_SCANCODE_F6; break; case XK_F7: sc = RDP_SCANCODE_F7; break; case XK_F8: sc = RDP_SCANCODE_F8; break;
		case XK_F9: sc = RDP_SCANCODE_F9; break; case XK_F10: sc = RDP_SCANCODE_F10; break; case XK_F11: sc = RDP_SCANCODE_F11; break; case XK_F12: sc = RDP_SCANCODE_F12; break;
		default: break;
	}
	// Harf/sayı/simge Unicode olarak gider (Türkçe metin dahil). Ctrl/Alt/Win gibi değiştiriciler ve özel tuşlar scancode'dur
	// (yukarıdaki switch); tarayıcı kısayolu ayrı tuş olaylarıyla (ör. Ctrl basılı + harf) yollar, her olay burada ayrı işlenir.
	if (sc) { freerdp_input_send_keyboard_event_ex(in, bas, FALSE, sc); return; }
	if (k >= 0x20 && k < 0x100) freerdp_input_send_unicode_keyboard_event(in, bas ? 0 : KBD_FLAGS_RELEASE, (UINT16)k);
	else if ((k & 0xff000000) == 0x01000000) freerdp_input_send_unicode_keyboard_event(in, bas ? 0 : KBD_FLAGS_RELEASE, (UINT16)(k & 0xffff));
}
static void fare(int m, int x, int y, rfbClientPtr cl) {
	golge* g = cl->screen->screenData; rdpInput* in = g->common.context.input; static int e = 0; int d = m ^ e;
	if (!d) freerdp_input_send_mouse_event(in, PTR_FLAGS_MOVE, x, y);
	if (d & 1) freerdp_input_send_mouse_event(in, PTR_FLAGS_BUTTON1 | ((m & 1) ? PTR_FLAGS_DOWN : 0), x, y);
	if (d & 2) freerdp_input_send_mouse_event(in, PTR_FLAGS_BUTTON3 | ((m & 2) ? PTR_FLAGS_DOWN : 0), x, y);
	if (d & 4) freerdp_input_send_mouse_event(in, PTR_FLAGS_BUTTON2 | ((m & 4) ? PTR_FLAGS_DOWN : 0), x, y);
	if (d & m & 8) freerdp_input_send_mouse_event(in, PTR_FLAGS_WHEEL | 0x78, x, y);
	if (d & m & 16) freerdp_input_send_mouse_event(in, PTR_FLAGS_WHEEL | PTR_FLAGS_WHEEL_NEGATIVE | (0x100 - 0x78), x, y);
	e = m; rfbDefaultPtrAddEvent(m, x, y, cl);
}

static BOOL kanallar(freerdp* i) { golge* g = (golge*)i->context; BOOL r = freerdp_client_load_channels(i); freerdp_settings_set_bool(i->context->settings, FreeRDP_NlaSecurity, g->nla); return r; }
static BOOL once(freerdp* i) { (void)i; return TRUE; }
static BOOL sonra(freerdp* i) {
	golge* g = (golge*)i->context; rdpContext* c = i->context; YAZ("BAGLANDI");
	if (!gdi_init(i, PIXEL_FORMAT_BGRX32)) return FALSE;
	BILDIR("OLCU=%ux%u", c->gdi->width, c->gdi->height);   // köprü çözünürlüğü buradan okur
	c->update->BeginPaint = cizBasla; c->update->EndPaint = cizBitti; c->update->DesktopResize = boyut;
	rdpPointer p = { 0 }; p.size = sizeof(imlec); p.New = imNew; p.Free = imFree; p.Set = imSet; p.SetNull = imBos; p.SetDefault = imVars; p.SetPosition = imKonum; graphics_register_pointer(c->graphics, &p);
	int ac = 1; char* av[] = { "golge-rdp", NULL };
	g->rfb = rfbGetScreen(&ac, av, c->gdi->width, c->gdi->height, 8, 3, 4);
	if (!g->rfb) { BILDIR("RFB kurulamadi"); return FALSE; }
	g->rfb->frameBuffer = (char*)c->gdi->primary_buffer; g->rfb->paddedWidthInBytes = c->gdi->stride;
	g->rfb->serverFormat.redShift = 16; g->rfb->serverFormat.greenShift = 8; g->rfb->serverFormat.blueShift = 0;
	g->rfb->port = g->rfb->ipv6port = g->vncPort; g->rfb->listenInterface = htonl(INADDR_LOOPBACK); g->rfb->alwaysShared = TRUE; g->rfb->desktopName = "ankamon-rdp"; g->rfb->screenData = g;
	if (g->kontrol) { g->rfb->kbdAddEvent = tus; g->rfb->ptrAddEvent = fare; }   // salt izlemede girdi işlevi bağlanmaz
	g->rfb->deferUpdateTime = 5; g->rfb->cursor = NULL;
	rfbInitServer(g->rfb);
	if (g->rfb->listenSock < 0 && g->rfb->listen6Sock < 0) { BILDIR("RFB portu %d dinlenemedi", g->vncPort); return FALSE; }
	BILDIR("VNC 127.0.0.1:%d", g->vncPort);
	return TRUE;
}
static void bitti(freerdp* i) { gdi_free(i); }
// Bağlantı SSH ile kimliklenmiş loopback üzerinde ve davet güvendiğimiz cihazdan geldiği için sertifika kabul edilir.
static DWORD sertifika(freerdp* i, const char* h, UINT16 p, const char* cn, const char* su, const char* is, const char* fp, DWORD fl) { (void)i; (void)h; (void)p; (void)su; (void)is; (void)fl; YAZ("sertifika cn=%s parmak=%.20s", cn, fp); return 2; }
static DWORD sertifika2(freerdp* i, const char* h, UINT16 p, const char* cn, const char* su, const char* is, const char* fp, const char* a, const char* b, const char* o, DWORD fl) { (void)a; (void)b; (void)o; return sertifika(i, h, p, cn, su, is, fp, fl); }
static BOOL kimlik(freerdp* i, char** u, char** p, char** d, rdp_auth_reason r) { (void)i; (void)u; (void)p; (void)d; (void)r; return TRUE; }

static BOOL yeni(freerdp* i, rdpContext* c) { (void)c; i->PreConnect = once; i->PostConnect = sonra; i->PostDisconnect = bitti; i->LoadChannels = kanallar; i->VerifyCertificateEx = sertifika; i->VerifyChangedCertificateEx = sertifika2; i->AuthenticateEx = kimlik; return TRUE; }
static void bosalt(freerdp* i, rdpContext* c) { (void)i; (void)c; }

int main(int argc, char** argv) {
	T0 = simdi(); signal(SIGINT, sinyal); signal(SIGTERM, sinyal); signal(SIGPIPE, SIG_IGN);
	ayrintili = getenv("GOLGE_LOG") != NULL;
	const char *davet = "-", *kul = "", *hedef = NULL, *kod = "hepsi"; const char* par = getenv("RDP_PAROLA");
	BOOL nla = TRUE, kontrol = FALSE; int vnc = 0; double ilkKareSn = 10;
	for (int k = 1; k + 1 < argc; k += 2) {
		const char *a = argv[k], *v = argv[k + 1];
		if (!strcmp(a, "--davet")) davet = v; else if (!strcmp(a, "--kul")) kul = v; else if (!strcmp(a, "--nla")) nla = atoi(v); else if (!strcmp(a, "--kontrol")) kontrol = atoi(v);
		else if (!strcmp(a, "--vnc")) vnc = atoi(v); else if (!strcmp(a, "--hedef")) hedef = v; else if (!strcmp(a, "--kod")) kod = v; else if (!strcmp(a, "--ilk-kare-sn")) ilkKareSn = atof(v);
		else { BILDIR("bilinmeyen argüman %s", a); return 2; }
	}
	if (vnc <= 0 || !hedef) { BILDIR("--vnc <port> ve --hedef ip:port zorunlu"); return 2; }
	char buf[32768]; FILE* f = strcmp(davet, "-") ? fopen(davet, "r") : stdin; if (!f) { BILDIR("davet açılamadı: %s", davet); return 2; }
	size_t n = fread(buf, 1, sizeof buf - 1, f); if (f != stdin) fclose(f); buf[n] = 0; while (n && (buf[n-1] == '\n' || buf[n-1] == '\r')) buf[--n] = 0;
	if (!strchr(buf, '<')) { BILDIR("davet boş/geçersiz"); return 2; }
	RDP_CLIENT_ENTRY_POINTS ep = { 0 }; ep.Size = sizeof ep; ep.Version = RDP_CLIENT_INTERFACE_VERSION; ep.ContextSize = sizeof(golge); ep.ClientNew = yeni; ep.ClientFree = bosalt;
	rdpContext* c = freerdp_client_context_new(&ep); if (!c) return 1; golge* g = (golge*)c; rdpSettings* s = c->settings; g->nla = nla; g->kontrol = kontrol; g->vncPort = vnc;
	rdpAssistanceFile* af = freerdp_assistance_file_new();
	if (freerdp_assistance_set_connection_string2(af, buf, "") < 0 || !freerdp_assistance_populate_settings_from_assistance_file(af, s)) { BILDIR("davet çözülemedi"); return 2; }
	// Hedefi daima SSH iletim ucuna sabitle: davetteki link-local IPv6'da FreeRDP ~134 sn asılır.
	char h[128]; snprintf(h, sizeof h, "%s", hedef); char* ik = strrchr(h, ':'); if (!ik) { BILDIR("--hedef ip:port olmalı"); return 2; } *ik = 0;
	freerdp_target_net_addresses_free(s); freerdp_settings_set_string(s, FreeRDP_ServerHostname, h); freerdp_settings_set_uint32(s, FreeRDP_ServerPort, atoi(ik + 1));
	freerdp_settings_set_string(s, FreeRDP_Username, kul); if (par) freerdp_settings_set_string(s, FreeRDP_Password, par); freerdp_settings_set_string(s, FreeRDP_Domain, "");
	freerdp_settings_set_bool(s, FreeRDP_NlaSecurity, nla); freerdp_settings_set_bool(s, FreeRDP_TlsSecurity, TRUE); freerdp_settings_set_bool(s, FreeRDP_RdpSecurity, FALSE);
	freerdp_settings_set_bool(s, FreeRDP_RemoteAssistanceRequestControl, kontrol);
	freerdp_settings_set_bool(s, FreeRDP_SoftwareGdi, TRUE); freerdp_settings_set_uint32(s, FreeRDP_ColorDepth, 32); freerdp_settings_set_uint32(s, FreeRDP_TcpConnectTimeout, 8000);
	BOOL hepsi = !strcmp(kod, "hepsi");
	freerdp_settings_set_bool(s, FreeRDP_RemoteFxCodec, hepsi || strstr(kod, "rfx") != NULL); freerdp_settings_set_bool(s, FreeRDP_NSCodec, hepsi || strstr(kod, "nsc") != NULL);
	freerdp_settings_set_bool(s, FreeRDP_FastPathOutput, TRUE); freerdp_settings_set_bool(s, FreeRDP_SurfaceCommandsEnabled, TRUE); freerdp_settings_set_bool(s, FreeRDP_SurfaceFrameMarkerEnabled, TRUE); freerdp_settings_set_uint32(s, FreeRDP_FrameAcknowledge, 2);
	if (strstr(kod, "gfx")) { freerdp_settings_set_bool(s, FreeRDP_SupportGraphicsPipeline, TRUE); freerdp_settings_set_bool(s, FreeRDP_GfxH264, TRUE); freerdp_settings_set_bool(s, FreeRDP_SupportDynamicChannels, TRUE); }
	freerdp_settings_set_bool(s, FreeRDP_NetworkAutoDetect, FALSE); freerdp_settings_set_uint32(s, FreeRDP_ConnectionType, CONNECTION_TYPE_LAN); freerdp_settings_set_bool(s, FreeRDP_AudioPlayback, FALSE); freerdp_settings_set_bool(s, FreeRDP_RedirectClipboard, FALSE);
	freerdp_settings_set_uint32(s, FreeRDP_LargePointerFlag, LARGE_POINTER_FLAG_96x96);
	BILDIR("baglaniyor %s:%s (nla=%d kontrol=%d)", h, ik + 1, nla, kontrol);
	int cikis = 0;
	if (!freerdp_connect(c->instance)) { UINT32 e = freerdp_get_last_error(c); BILDIR("BAGLANTI BASARISIZ 0x%08x %s", e, freerdp_get_last_error_name(e)); cikis = 1; }
	else {
		double b = simdi();
		while (!dur && !freerdp_shall_disconnect_context(c)) {
			HANDLE hs[64]; DWORD hn = freerdp_get_event_handles(c, hs, 64); if (!hn) break;
			WaitForMultipleObjects(hn, hs, FALSE, 8);
			if (!freerdp_check_event_handles(c)) { UINT32 e = freerdp_get_last_error(c); YAZ("OLAY DONGUSU BITTI 0x%08x %s", e, freerdp_get_last_error_name(e)); break; }
			if (g->rfb) { while (rfbProcessEvents(g->rfb, 0)) {} }
			if (!g->ilk && simdi() - b > ilkKareSn) { BILDIR("ilk kare %.0f sn içinde gelmedi", ilkKareSn); cikis = 3; break; }
		}
		if (!cikis && !g->ilk) cikis = 3;
		UINT32 ei = freerdp_error_info(c->instance); YAZ("BITTI kare=%llu hata-bilgi=0x%08x %s", (unsigned long long)g->kare, ei, freerdp_get_error_info_name(ei));
		freerdp_disconnect(c->instance);
	}
	freerdp_client_context_free(c); return cikis;
}
