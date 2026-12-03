#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <WebKit/WebKit.h>
#import <dlfcn.h>
#import <ghostty.h>
#import <objc/runtime.h>

@interface GhosttyProbePane : NSView
@end

@implementation GhosttyProbePane
- (BOOL)acceptsFirstResponder { return YES; }
@end

static NSString *openedURL;

static void require(BOOL condition, NSString *message) {
    if (condition) return;
    fprintf(stderr, "%s\n", message.UTF8String);
    exit(1);
}

static void wakeup(void *userdata) { /* waitFor pumps the app on the main thread. */ }

static ghostty_clipboard_read_result_e noClipboardRead(void *userdata, ghostty_clipboard_e clipboard,
        void *request, const char *const *mimes, size_t count, bool list) {
    return GHOSTTY_CLIPBOARD_READ_UNAVAILABLE;
}

static void denyClipboardRead(void *userdata, const ghostty_clipboard_confirm_s *confirm,
        void *request, ghostty_clipboard_request_e kind) {
    ghostty_surface_t *surface = userdata;
    if (surface && *surface) ghostty_surface_deny_clipboard_request(*surface, request);
}

static void ignoreClipboardWrite(void *userdata, ghostty_clipboard_e clipboard,
        const ghostty_clipboard_content_s *content, size_t count, bool confirm) {}

static bool handleAction(ghostty_app_t app, ghostty_target_s target, ghostty_action_s action) {
    if (action.tag == GHOSTTY_ACTION_OPEN_URL && action.action.open_url.kind == GHOSTTY_ACTION_OPEN_URL_KIND_OSC8) {
        ghostty_action_open_url_s url = action.action.open_url;
        openedURL = [[NSString alloc] initWithBytes:url.url length:url.len encoding:NSUTF8StringEncoding];
        return true;
    }
    return false;
}

static void waitFor(ghostty_app_t app, BOOL (^done)(void), NSString *message) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:6];
    while (deadline.timeIntervalSinceNow > 0) {
        ghostty_app_tick(app);
        if (done()) return;
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
    }
    require(NO, message);
}

static NSString *selection(ghostty_surface_t surface) {
    ghostty_surface_binding_action(surface, "select_all", strlen("select_all"));
    ghostty_text_s text = {0};
    if (!ghostty_surface_read_selection(surface, &text)) return @"";
    NSString *value = [[NSString alloc] initWithBytes:text.text length:text.text_len encoding:NSUTF8StringEncoding];
    ghostty_surface_free_text(surface, &text);
    return value;
}

static double windowGreen(ghostty_app_t app, NSWindow *window) {
    const CGWindowID windowID = (CGWindowID)window.windowNumber;
    __block NSNumber *green = nil;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES
        completionHandler:^(SCShareableContent *content, NSError *error) {
        for (SCWindow *entry in content.windows) {
            if (entry.windowID != windowID) continue;
            SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:entry];
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.width = 640;
            config.height = 200;
            [SCScreenshotManager captureImageWithFilter:filter configuration:config
                completionHandler:^(CGImageRef image, NSError *captureError) {
                if (!image) return;
                NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:image];
                NSColor *color = [[bitmap colorAtX:480 y:100] colorUsingColorSpace:NSColorSpace.deviceRGBColorSpace];
                dispatch_async(dispatch_get_main_queue(), ^{ green = @(round(color.greenComponent * 255)); });
            }];
            break;
        }
    }];
    waitFor(app, ^BOOL { return green != nil; }, @"WindowServer did not return the probe window; check Screen Recording permission");
    return green.doubleValue;
}

int main(int argc, char *argv[]) {
    @autoreleasepool {
        require(argc == 2, @"Pass a private worktree scratch directory");
        ghostty_info_s info = ghostty_info();
        fprintf(stderr, "Ghostty %.*s: entering init\n", (int)info.version_len, info.version);
        // Validate the exported ABI before allocating AppKit and WebKit surfaces.
        int (*initialize)(uintptr_t, char **) = dlsym(RTLD_DEFAULT, "ghostty_init");
        require(initialize && initialize(1, argv) == GHOSTTY_SUCCESS, @"Ghostty initialization failed");
        NSString *scratch = @(argv[1]);
        NSString *configPath = [scratch stringByAppendingPathComponent:@"ghostty-probe.conf"];
        NSString *childPath = [scratch stringByAppendingPathComponent:@"probe-child.sh"];
        require([@"shell-integration = none\nbackground = 000000\nbackground-opacity = 0.5\n"
                  "window-padding-x = 0\nwindow-padding-y = 0\ncopy-on-select = false\n"
                  "command = direct:/bin/sh probe-child.sh\n" writeToFile:configPath atomically:YES
                  encoding:NSUTF8StringEncoding error:NULL], @"Could not write isolated Ghostty config");
        require([@"set -e\n/bin/stty raw -echo\nfile=\"input-${GHOSTTY_PROBE_PANE:?}\"\n"
                  ": > \"$file\"\nprintf '\\033]8;;https://example.invalid/ghostty-probe\\007PANE-%s\\033]8;;\\007\\r\\n' \"$GHOSTTY_PROBE_PANE\"\n"
                  "exec /bin/cat > \"$file\"\n" writeToFile:childPath atomically:YES
                  encoding:NSUTF8StringEncoding error:NULL], @"Could not write isolated child fixture");

        [NSApplication.sharedApplication setActivationPolicy:NSApplicationActivationPolicyAccessory];
        [NSApplication.sharedApplication finishLaunching];
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(100, 100, 640, 200)
            styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
        window.title = @"GhosttyKit isolated embedding probe";
        WKWebViewConfiguration *webConfig = [WKWebViewConfiguration new];
        webConfig.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
        WKWebView *web = [[WKWebView alloc] initWithFrame:window.contentView.bounds configuration:webConfig];
        [web loadHTMLString:@"<body style='margin:0;background:#00e000'></body>" baseURL:nil];
        [window.contentView addSubview:web];
        NSArray<GhosttyProbePane *> *panes = @[
            [[GhosttyProbePane alloc] initWithFrame:NSMakeRect(0, 0, 320, 200)],
            [[GhosttyProbePane alloc] initWithFrame:NSMakeRect(320, 0, 320, 200)],
        ];
        for (GhosttyProbePane *pane in panes) [window.contentView addSubview:pane];
        [window orderFrontRegardless];

        ghostty_config_t config = ghostty_config_new();
        ghostty_config_load_file(config, configPath.fileSystemRepresentation);
        ghostty_config_finalize(config);
        ghostty_runtime_config_s runtime = {
            .action_cb = handleAction, .wakeup_cb = wakeup,
            .read_clipboard_cb = noClipboardRead, .confirm_read_clipboard_cb = denyClipboardRead,
            .write_clipboard_cb = ignoreClipboardWrite,
        };
        ghostty_app_t app = ghostty_app_new(&runtime, config);
        require(app != NULL, @"Could not create Ghostty app");
        ghostty_surface_t surfaces[2] = {0};
        for (NSUInteger index = 0; index < panes.count; index++) {
            GhosttyProbePane *pane = panes[index];
            ghostty_env_var_s variable = {"GHOSTTY_PROBE_PANE", index == 0 ? "0" : "1"};
            ghostty_surface_config_s options = ghostty_surface_config_new();
            options.platform_tag = GHOSTTY_PLATFORM_MACOS;
            options.platform.macos.nsview = (__bridge void *)pane;
            options.userdata = &surfaces[index];
            options.context = GHOSTTY_SURFACE_CONTEXT_SPLIT;
            options.scale_factor = window.backingScaleFactor;
            options.working_directory = scratch.fileSystemRepresentation;
            options.env_vars = &variable;
            options.env_var_count = 1;
            surfaces[index] = ghostty_surface_new(app, &options);
            require(surfaces[index] && pane.layer, @"Failed to create a Ghostty Metal pane");
            NSSize size = [pane convertRectToBacking:pane.bounds].size;
            ghostty_surface_set_size(surfaces[index], size.width, size.height);
        }
        ghostty_surface_t left = surfaces[0], right = surfaces[1];
        waitFor(app, ^BOOL { return [selection(left) containsString:@"PANE-0"] && [selection(right) containsString:@"PANE-1"]; },
                @"Ghostty did not render the two isolated PTY markers");
        uint64_t leftPID = ghostty_surface_foreground_pid(left), rightPID = ghostty_surface_foreground_pid(right);
        require(leftPID && rightPID && leftPID != rightPID, @"Expected two local foreground children");

        // Same ANSI output bytes as NativeTerminalWire.Event.output. The public text entry point routes them to PTY input.
        const char *payload = "\033[31mWIRE-ONLY\033[0m";
        NSString *leftLog = [scratch stringByAppendingPathComponent:@"input-0"];
        NSString *rightLog = [scratch stringByAppendingPathComponent:@"input-1"];
        NSData *expected = [NSData dataWithBytes:payload length:strlen(payload)];
        ghostty_surface_text(left, payload, strlen(payload));
        waitFor(app, ^BOOL { return [[NSData dataWithContentsOfFile:leftLog] isEqualToData:expected]; }, @"PTY did not receive the input payload verbatim");
        require(![selection(left) containsString:@"WIRE-ONLY"], @"Ghostty unexpectedly rendered the payload as output");
        fputs("GhosttyKit: external VT bytes passed to ghostty_surface_text went to the local PTY verbatim and did not render\n", stderr);

        require([window makeFirstResponder:panes[1]] && window.firstResponder == panes[1], @"Second pane did not take focus");
        ghostty_surface_set_focus(left, false);
        ghostty_surface_set_focus(right, true);
        NSPoint point = NSMakePoint(475, 100);
        require([window.contentView hitTest:point] == panes[1], @"Second Ghostty pane received no hit");
        panes[1].hidden = YES;
        ghostty_surface_set_occlusion(right, false);
        require([[window.contentView hitTest:point] isDescendantOf:web], @"Hidden Ghostty pane did not pass hits through to WebKit");
        waitFor(app, ^BOOL { return !web.isLoading; }, @"WebKit background did not load");
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.5]];
        double uncovered = windowGreen(app, window);
        panes[1].hidden = NO;
        ghostty_surface_set_occlusion(right, true);
        ghostty_surface_refresh(right);
        waitFor(app, ^BOOL { return panes[1].layer.contents != nil; }, @"Metal layer did not present a drawable");
        double covered = windowGreen(app, window);
        require(covered > 15 && uncovered - covered > 25,
                [NSString stringWithFormat:@"Transparency check failed (green %.0f / %.0f)", covered, uncovered]);

        ghostty_surface_size_s grid = ghostty_surface_size(left);
        ghostty_surface_mouse_pos(left, grid.cell_width_px * 1.5 / window.backingScaleFactor,
                                   grid.cell_height_px * 0.5 / window.backingScaleFactor, GHOSTTY_MODS_SUPER);
        ghostty_surface_mouse_button(left, GHOSTTY_MOUSE_PRESS, GHOSTTY_MOUSE_LEFT, GHOSTTY_MODS_SUPER);
        ghostty_surface_mouse_button(left, GHOSTTY_MOUSE_RELEASE, GHOSTTY_MOUSE_LEFT, GHOSTTY_MODS_SUPER);
        waitFor(app, ^BOOL { return [openedURL isEqualToString:@"https://example.invalid/ghostty-probe"]; }, @"No OSC 8 URL action");

        ghostty_surface_preedit(right, "zhong", 5);
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.15]];
        require([NSData dataWithContentsOfFile:rightLog].length == 0, @"IME preedit wrote child input");
        ghostty_surface_preedit(right, NULL, 0);
        NSData *commit = [@"中文" dataUsingEncoding:NSUTF8StringEncoding];
        ghostty_surface_text(right, commit.bytes, commit.length);
        waitFor(app, ^BOOL { return [[NSData dataWithContentsOfFile:rightLog] isEqualToData:commit]; }, @"IME commit did not reach the second child");

        printf("GhosttyKit: 2 local PTYs, Metal layers %s/%s, selection and OSC 8 passed\n", class_getName(panes[0].layer.class), class_getName(panes[1].layer.class));
        printf("GhosttyKit: focus, hit-through and occlusion passed; WebKit green %.0f under Metal, %.0f uncovered\n", covered, uncovered);
        puts("GhosttyKit: preedit sent zero bytes; CJK commit reached the second child only");
        [window orderOut:nil];
        ghostty_surface_free(right);
        ghostty_surface_free(left);
        ghostty_app_free(app);
        ghostty_config_free(config);
    }
    return 0;
}
