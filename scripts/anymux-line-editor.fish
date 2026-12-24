# Anymux desktop editing for interactive tmux fish shells (fish 4.x).
status is-interactive; and test -n "$TMUX_PANE"; or return 0
functions -q _anymux_line_state; and return 0

function _anymux_line_end
    printf '\e]7512;off\e\\'
end

# Report character coordinates only. The client reads the visible cells from
# xterm, so the prompt, right prompt and autosuggestions stay outside selection.
function _anymux_line_state
    if status is-interactive-read; or test "$fish_bind_mode" != "$_anymux_edit_mode"
        _anymux_line_end
        return
    end
    if commandline --search-field >/dev/null 2>&1
        _anymux_line_end
        return
    end
    set -l lines (commandline -b)
    if test (count $lines) -gt 1
        _anymux_line_end
        return
    end
    set -l buf "$lines[1]"
    set -l len (string length -- "$buf")
    if test $len -gt 9999; or string match -qr '[[:cntrl:]]' -- "$buf"
        _anymux_line_end
        return
    end
    set -l cur (commandline -C)
    set -l wid (string length --visible -- "$buf")
    printf '\e]7512;fish;%s;%s;%s\e\\' $cur $len $wid
end

function _anymux_can_edit
    test "$_anymux_saved_mode" = "$_anymux_edit_mode"
    and not status is-interactive-read
    and not commandline --search-field >/dev/null 2>&1
end

function _anymux_pkt_start
    set -g _anymux_in_pkt 1
    set -g _anymux_saved_mode "$fish_bind_mode"
    set -g _anymux_pkt ''
    set -e _anymux_paste_args
    set -g fish_bind_mode anymux_pkt
end

function _anymux_pkt_restore
    set -g _anymux_pkt ''
    set -e _anymux_paste_args
    if set -q _anymux_saved_mode; and test -n "$_anymux_saved_mode"
        set -g fish_bind_mode "$_anymux_saved_mode"
    else
        set -g fish_bind_mode "$_anymux_edit_mode"
    end
    set -e _anymux_in_pkt
end

function _anymux_pkt_abort
    set -e fish_key
    _anymux_pkt_restore
    _anymux_line_state
end

function _anymux_pkt_post_state
    if set -q _anymux_in_pkt
        return
    end
    _anymux_line_state
end

function _anymux_pkt_op
    set -g _anymux_pkt "$fish_key"
    set -e fish_key
    if test "$_anymux_pkt" = M
        set -g fish_bind_mode anymux_m
    else
        set -g fish_bind_mode anymux_args
    end
end

# Move cursor via input functions so clicks never push cursor-only undo entries.
# Fall back to commandline -C only while the completion pager is open.
function _anymux_pkt_move_digit
    set -l ch "$fish_key"
    set -e fish_key
    set -g _anymux_pkt "$_anymux_pkt$ch"
    if test (string length -- "$_anymux_pkt") -lt 13
        return
    end
    set -l pkt "$_anymux_pkt"
    _anymux_pkt_restore
    if _anymux_can_edit
        set -l start (string replace -r '^0+(?=\d)' '' -- (string sub -s 2 -l 4 -- "$pkt"))
        set -l lines (commandline -b)
        if test (count $lines) -le 1
            set -l len (string length -- "$lines[1]")
            if test $start -le $len
                set -l cur (commandline -C)
                set -l delta (math $start - $cur)
                if test $delta -ne 0
                    if commandline -P
                        commandline -C $start
                    else if test $delta -gt 0
                        set -l ops (string repeat -n $delta 'forward-single-char ' | string split ' ')
                        commandline -f $ops[1..-2]
                    else
                        set -l ops (string repeat -n (math -- -$delta) 'backward-char ' | string split ' ')
                        commandline -f $ops[1..-2]
                    end
                end
            end
        end
    end
end

# Fixed-size numeric ranges in character offsets, never shell source.
function _anymux_pkt_digit
    set -l ch "$fish_key"
    set -e fish_key
    set -g _anymux_pkt "$_anymux_pkt$ch"
    if test (string length -- "$_anymux_pkt") -lt 13
        return
    end
    set -l pkt "$_anymux_pkt"
    set -g _anymux_pkt ''
    set -l op (string sub -s 1 -l 1 -- "$pkt")
    set -l start (string replace -r '^0+(?=\d)' '' -- (string sub -s 2 -l 4 -- "$pkt"))
    set -l finish (string replace -r '^0+(?=\d)' '' -- (string sub -s 6 -l 4 -- "$pkt"))
    set -l size (string replace -r '^0+(?=\d)' '' -- (string sub -s 10 -l 4 -- "$pkt"))
    if test "$op" = P
        set -g _anymux_paste_args $start $finish $size
        set -g fish_bind_mode anymux_paste
        return
    end
    _anymux_pkt_restore
    if test "$op" = D; and _anymux_can_edit
        set -l lines (commandline -b)
        if test (count $lines) -le 1
            set -l buf "$lines[1]"
            set -l len (string length -- "$buf")
            if test $size -eq $len -a $start -lt $finish -a $finish -le $size
                set -l before ''
                if test $start -gt 0
                    set before (string sub -s 1 -l $start -- "$buf")
                end
                set -l after ''
                if test $finish -lt $len
                    set after (string sub -s (math $finish + 1) -- "$buf")
                end
                commandline -r -- "$before$after"
                commandline -C $start
            end
        end
    end
    _anymux_line_state
end

function _anymux_pkt_undo
    _anymux_pkt_restore
    if _anymux_can_edit
        commandline -f undo
    end
end

function _anymux_pkt_redo
    _anymux_pkt_restore
    if _anymux_can_edit
        commandline -f redo
    end
end

function _anymux_shift_delete
    if commandline --search-mode
        commandline -f history-delete
    else
        commandline -f backward-delete-char
    end
end

if not functions -q _anymux_orig_fish_paste
    functions -c __fish_paste _anymux_orig_fish_paste
end

function __fish_paste
    # Consume the complete paste even if the range has gone stale or the mode
    # changed in flight. Fish wraps __fish_paste in one undo group.
    if set -q _anymux_paste_args[3]
        set -l start $_anymux_paste_args[1]
        set -l finish $_anymux_paste_args[2]
        set -l size $_anymux_paste_args[3]
        _anymux_pkt_restore
        if _anymux_can_edit
            set -l lines (commandline -b)
            if test (count $lines) -le 1
                set -l buf "$lines[1]"
                set -l len (string length -- "$buf")
                if test $size -eq $len -a $start -lt $finish -a $finish -le $size
                    set -l before ''
                    if test $start -gt 0
                        set before (string sub -s 1 -l $start -- "$buf")
                    end
                    set -l after ''
                    if test $finish -lt $len
                        set after (string sub -s (math $finish + 1) -- "$buf")
                    end
                    set -l ins "$argv[1]"
                    if string match -q -- '*'\r'*' "$ins"
                        set -l ins_parts (string replace -ra -- '\r\n?' '\n' "$ins")
                        set -l ins_len (math (string length -- $ins_parts | string join +) + (count $ins_parts) - 1)
                        set -l full_parts (string replace -ra -- '\r\n?' '\n' "$before$ins$after")
                        commandline -r -- $full_parts
                        commandline -C (math $start + $ins_len)
                    else
                        commandline -r -- "$before$ins$after"
                        commandline -C (math $start + (string length -- "$ins"))
                    end
                end
            end
        end
        _anymux_line_state
        return
    end
    _anymux_orig_fish_paste $argv
    _anymux_line_state
end

function _anymux_wrap_line -a layer line
    string match -qr '^bind ' -- "$line"; or return
    printf '%s\n' "$line" | read -a -t -l toks
    set -l i 2
    set -l n (count $toks)
    set -l bmode default
    set -l smode ''
    while test $i -le $n
        switch $toks[$i]
            case --preset --user -s --silent
                set i (math $i + 1)
            case -M --mode
                set bmode $toks[(math $i + 1)]
                set i (math $i + 2)
            case -m --sets-mode
                set smode $toks[(math $i + 1)]
                set i (math $i + 2)
            case --
                set i (math $i + 1)
                break
            case '*'
                break
        end
    end
    test $i -ge $n; and return
    set -l key $toks[$i]
    set -l acts $toks[(math $i + 1)..$n]
    test "$key" = \uE0A8; and return
    test "$acts[-1]" = _anymux_line_state; and return
    if test (count $acts) -eq 3 -a "$acts[1]" = history-delete -a "$acts[2]" = or -a "$acts[3]" = backward-delete-char
        set acts _anymux_shift_delete
    end
    if test -n "$smode"
        test "$smode" = "$_anymux_edit_mode"; or return
        bind $layer -M $bmode -m $smode -- $key $acts _anymux_line_state
    else
        bind $layer -M $bmode -- $key $acts _anymux_line_state
    end
end

function _anymux_install_bindings -a mode
    set -g _anymux_edit_mode "$mode"
    for line in (bind --preset -M "$mode")
        _anymux_wrap_line --preset "$line"
    end
    for line in (bind --user -M "$mode")
        _anymux_wrap_line --user "$line"
    end
    if test "$mode" = insert
        for line in (bind --preset | string match -e -- ' -m insert ')
            _anymux_wrap_line --preset "$line"
        end
        for line in (bind --user | string match -e -- ' -m insert ')
            _anymux_wrap_line --user "$line"
        end
        # Also catch in-flight edit packets in non-insert vi modes so their
        # payload bytes are never interpreted as vi normal/visual/replace keys.
        for m in (bind --list-modes)
            string match -q 'anymux_*' -- "$m"; and continue
            bind --preset -M "$m" \uE0A8 _anymux_pkt_start
        end
    else
        bind --preset -M "$mode" \uE0A8 _anymux_pkt_start
    end
end

function _anymux_ensure_bindings
    set -l mode default
    if bind -M insert '' >/dev/null 2>&1
        set mode insert
    end
    if not bind --preset -M "$mode" \uE0A8 >/dev/null 2>&1
        _anymux_install_bindings "$mode"
    else
        set -g _anymux_edit_mode "$mode"
    end
end

# Private packet-parsing modes live in --user so key-binding reloads keep them.
bind --user -M anymux_pkt M get-key _anymux_pkt_op
bind --user -M anymux_pkt D get-key _anymux_pkt_op
bind --user -M anymux_pkt P get-key _anymux_pkt_op
bind --user -M anymux_pkt U,0,0,0,0,0,0,0,0,0,0,0,0 _anymux_pkt_undo _anymux_line_state
bind --user -M anymux_pkt R,0,0,0,0,0,0,0,0,0,0,0,0 _anymux_pkt_redo _anymux_line_state
bind --user -M anymux_pkt ctrl-c _anymux_pkt_restore clear-commandline _anymux_line_state
bind --user -M anymux_pkt '' get-key _anymux_pkt_abort

for _anymux_d in 0 1 2 3 4 5 6 7 8 9
    bind --user -M anymux_m $_anymux_d get-key _anymux_pkt_move_digit _anymux_pkt_post_state
    bind --user -M anymux_args $_anymux_d get-key begin-undo-group _anymux_pkt_digit end-undo-group
end
bind --user -M anymux_m ctrl-c _anymux_pkt_restore clear-commandline _anymux_line_state
bind --user -M anymux_m '' get-key _anymux_pkt_abort
bind --user -M anymux_args ctrl-c _anymux_pkt_restore clear-commandline _anymux_line_state
bind --user -M anymux_args '' get-key _anymux_pkt_abort

bind --user -M anymux_paste ctrl-c _anymux_pkt_restore clear-commandline _anymux_line_state
bind --user -M anymux_paste '' get-key _anymux_pkt_abort
set -e _anymux_d

function _anymux_on_prompt --on-event fish_prompt
    set -l saved_status $status
    _anymux_ensure_bindings
    _anymux_line_state
    return $saved_status
end

function _anymux_on_preexec --on-event fish_preexec
    _anymux_line_end
end

function _anymux_on_cancel --on-event fish_cancel
    _anymux_line_state
end

function _anymux_on_exit --on-event fish_exit
    _anymux_line_end
end

function _anymux_on_mode_change --on-variable fish_bind_mode
    if set -q _anymux_in_pkt
        return
    end
    _anymux_line_state
end

set -g _anymux_edit_mode default
if set -q __fish_active_key_bindings
    _anymux_ensure_bindings
end
