const assert = require('assert');
const os = require('os');

const vscode = require('vscode');

const rainbow_utils = require('../../rainbow_utils.js');
const unit_tests = require('./unit_tests.js');


// The only reason why we are importing extension as a module here is to run some small unit tests like autodetect_dialect_frequency_based.
// All other functionality such as commands and highlighting would work without this import/require line, since the extension is activated using VSCode internal mechanisms.
// So the require/import extension line below can be deleted and all of the main integration tests would still pass.
const extension = require('../../extension.js');


const is_web_ext = (os.homedir === undefined); // Runs as web extension in browser.

const rbql_wait_timeout_ms = 15000;
const dialect_wait_timeout_ms = 10000;


function get_visual_delay_ms() {
    let env_val = process.env.RAINBOW_CSV_TEST_DELAY_MS;
    if (env_val === undefined || env_val === '') {
        return null;
    }
    let parsed = Number(env_val);
    if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid RAINBOW_CSV_TEST_DELAY_MS value: ${env_val}`);
    }
    return parsed;
}


const VISUAL_DELAY_OVERRIDE_MS = get_visual_delay_ms();


function cap_delay_ms(default_ms) {
    return VISUAL_DELAY_OVERRIDE_MS === null ? default_ms : Math.min(default_ms, VISUAL_DELAY_OVERRIDE_MS);
}


function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}


function visual_sleep(default_ms) {
    return sleep(cap_delay_ms(default_ms));
}


function make_test_task_with_delay(test_task, default_delay_ms) {
    let result = Object.assign({}, test_task);
    result.integration_test_delay = cap_delay_ms(default_delay_ms);
    return result;
}


async function wait_for_rbql_report(timeout_ms=rbql_wait_timeout_ms) {
    let deadline = Date.now() + timeout_ms;
    while (Date.now() < deadline) {
        let report = await vscode.commands.executeCommand('rainbow-csv.InternalTest', {check_last_rbql_report: true});
        if (report !== null) {
            return report;
        }
        await sleep(50);
    }
    assert.fail(`Timed out waiting for RBQL report after ${timeout_ms}ms`);
}


async function run_rbql_and_wait_report(test_task, default_delay_ms=2000) {
    await vscode.commands.executeCommand('rainbow-csv.RBQL', make_test_task_with_delay(test_task, default_delay_ms));
    return await wait_for_rbql_report();
}


async function run_rbql_and_wait_result(test_task, original_uri, default_delay_ms=2000, timeout_ms=rbql_wait_timeout_ms) {
    await vscode.commands.executeCommand('rainbow-csv.RBQL', make_test_task_with_delay(test_task, default_delay_ms));
    let deadline = Date.now() + timeout_ms;
    while (Date.now() < deadline) {
        let report = await vscode.commands.executeCommand('rainbow-csv.InternalTest', {check_last_rbql_report: true});
        if (report && (report.error_type || report.error_msg)) {
            assert.fail(`RBQL query failed unexpectedly: ${report.error_type}: ${report.error_msg}`);
        }
        let editor = vscode.window.activeTextEditor;
        let warnings_state = await vscode.commands.executeCommand('rainbow-csv.InternalTest', {check_last_rbql_warnings: true});
        if (editor && editor.document && editor.document.uri.toString() !== original_uri.toString() && warnings_state && warnings_state.warnings !== null) {
            if (!is_web_ext && editor.document.uri.scheme === 'file') {
                // If an earlier query wrote to the same output path, VS Code may still hold the cached document until reloaded.
                await vscode.commands.executeCommand('workbench.action.files.revert');
            }
            return {'doc': editor.document, 'warnings': warnings_state.warnings};
        }
        await sleep(50);
    }
    assert.fail(`Timed out waiting for RBQL result document after ${timeout_ms}ms`);
}


async function run_dialect_and_wait(active_doc, expected_language_id, dialect_test_task, timeout_ms=dialect_wait_timeout_ms) {
    await vscode.commands.executeCommand('rainbow-csv.RainbowSeparator', make_test_task_with_delay(dialect_test_task, 1500));
    let deadline = Date.now() + timeout_ms;
    while (Date.now() < deadline) {
        if (active_doc.languageId === expected_language_id) {
            return;
        }
        await sleep(50);
    }
    assert.equal(active_doc.languageId, expected_language_id);
}


async function SetCursorToTheTopAtStartWorkaround() {
    await sleep(200);
    // Calling "cursorTop" is a workaround for in-UI testing mode - the file can be reopened with the cursor at some random position.
    // It is not clear how to properly fix this.
    await vscode.commands.executeCommand("cursorTop");
}


function log_message(msg) {
    console.log('###RAINBOW_CSV_UNIT_TEST_MESSAGE### ' + msg);
}


async function test_comment_prefix_js(test_folder_uri) {
    let [uri, active_doc, editor, lint_report] = [null, null, null, null];
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'countries_with_comments.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);

    lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(!lint_report.is_ok); // Lint is failing because we mistakenly treat comment lines as records.

    await SetCursorToTheTopAtStartWorkaround();
    await vscode.commands.executeCommand("cursorRightSelect");
    await vscode.commands.executeCommand("cursorRightSelect");
    await visual_sleep(1000);
    await vscode.commands.executeCommand('rainbow-csv.SetCommentPrefix');
    await visual_sleep(1500);

    lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(lint_report.is_ok); // Lint is OK because we marked comment lines as comments.
    await visual_sleep(1000);

    // Now lets toggle the comment.
    await vscode.commands.executeCommand("cursorTop");
    await vscode.commands.executeCommand("cursorRight");
    await vscode.commands.executeCommand("cursorRight");
    await visual_sleep(500);
    await vscode.commands.executeCommand("editor.action.commentLine");
    lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(!lint_report.is_ok); // Lint is failing again because we toggled the first comment line.
    await visual_sleep(1000);
    await vscode.commands.executeCommand("editor.action.commentLine");
    lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(lint_report.is_ok); // Lint is OK now because we toggled the first line again back to its comment state.
    await visual_sleep(1000);
    // Undo twice to avoid unsaved changes for RBQL.
    await vscode.commands.executeCommand("undo");
    await vscode.commands.executeCommand("undo");
    await visual_sleep(1000);

    let test_task = {rbql_backend: "js", rbql_query: "SELECT a.Country, a.Population", with_headers: true};
    let rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri, 1500);
    active_doc = rbql_result.doc;
    let num_lines_after_query = active_doc.lineCount;
    log_message(`Length after js query: ${num_lines_after_query}`);
    let expected_num_lines = 11; // 10 records + header.
    if (!is_web_ext) {
        expected_num_lines += 1; // Standard non-web CSV writer adds a newline at the end.
    }
    assert.equal(expected_num_lines, num_lines_after_query);
}


async function test_comment_prefix_python_rbql(test_folder_uri) {
    let [uri, active_doc, editor, lint_report] = [null, null, null, null];
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'countries_with_comments.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    // Don't need to select comment prefix again since we already did it for this file in the previous test.
    // Using Python native expressions to make sure that we are running python query.
    let test_task = {rbql_backend: "python", rbql_query: "SELECT '[{}]'.format(a.Country), int(a.Population) / 10", with_headers: true};
    let rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri, 1500);
    active_doc = rbql_result.doc;
    let num_lines_after_query = active_doc.lineCount;
    log_message(`Length after python query: ${num_lines_after_query}`);
    assert.equal(12, num_lines_after_query); // Ten records + header + trailing empty line = 12
}


async function test_rbql_node(test_folder_uri) {
    let [uri, active_doc, editor] = [null, null, null];

    // Test comment prefix and js query with it.
    await test_comment_prefix_js(test_folder_uri);
    // Test comment prefix with python query.
    await test_comment_prefix_python_rbql(test_folder_uri);

    // Test Python query.
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'university_ranking.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    let test_task = {rbql_backend: "python", with_headers: true, rbql_query: "select top 20 a1, math.ceil(float(a.total_score) * 100), a['university_name'], None, 'foo bar' order by a2"};
    let rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    assert.equal('["None values in output were replaced by empty strings"]', JSON.stringify(rbql_result.warnings));
    active_doc = rbql_result.doc;
    let length_after_query = active_doc.getText().length;
    log_message(`Length after python query: ${length_after_query}`);
    assert(length_after_query == 868 || length_after_query == 847 /* + 20 lines + 1 header line = 868 chars*/); // wc -c gives smaller value. Probably VSCode uses '\r\n' as line ends.

    // Test JS query.
    test_task = {rbql_backend: "js", with_headers: false, rbql_query: "select a2 * 10, a3, a3.length where NR > 1 order by a3.length limit 10"};
    rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    active_doc = rbql_result.doc;
    length_after_query = active_doc.getText().length;
    log_message(`Length after js query: ${length_after_query}`);
    assert.equal(268, length_after_query);

    // Test python3 command not being available (via substitution)
    test_task = {rbql_backend: "python", rbql_query: "select a1, 'foo'", python_cmd: 'badpythoncommand'};
    let state_report = await run_rbql_and_wait_report(test_task);
    assert.equal('Integration', state_report.error_type);
    assert(state_report.error_msg.includes('Make sure you have python3 installed'));

    // Test RBQL query error reporting.
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'university_ranking.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    test_task = {rbql_backend: "python", rbql_query: "select nonexistent_function(a1)"};
    state_report = await run_rbql_and_wait_report(test_task);
    assert.equal('query execution', state_report.error_type);
    assert.equal("At record 1, Details: name 'nonexistent_function' is not defined", state_report.error_msg);

    // Test with multiline records.
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'synthetic_rfc_newline_data.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    assert.equal(active_doc.languageId, 'dynamic csv');
    test_task = {rbql_backend: "js", rbql_query: "select '<<<<<', a3, a2, a1, '>>>>> NR: ' + NR"};
    rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    active_doc = rbql_result.doc;
    length_after_query = active_doc.getText().length;
    log_message(`Length after js multiline-record query: ${length_after_query}`);
    assert.equal(639, length_after_query);

    // Test RBQL JOIN query.
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'university_ranking.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    test_task = {rbql_backend: "python", with_headers: true, rbql_query: "select a.university_name, b.Country, b.Population, b['GDP per capita'] JOIN countries.csv on a.country == b.Country order by int(b.Population) desc"};
    rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    assert.equal('["The first record in JOIN file countries.csv was also treated as header (and skipped)"]', JSON.stringify(rbql_result.warnings));
    active_doc = rbql_result.doc;
    length_after_query = active_doc.getText().length;
    log_message(`Length after join query: ${length_after_query}`);
    // Not sure why it is 11592 and not 11610, when saving the file `wc -c` gives 11610.
    assert(length_after_query == 11592 || length_after_query == 11391 /* + 200 lines + 1 header line = 11592 chars*/);
    // We have 202 not 201 because the trailing '\n' maps to a trailing empty line in VSCode.
    assert.equal(202, active_doc.lineCount);

    // Test UPDATE, no warnings and copy back.
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'countries.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    let filename_before = active_doc.fileName;
    let length_before_query = active_doc.getText().length;
    editor = await vscode.window.showTextDocument(active_doc);
    assert(active_doc.getText().indexOf('oceania') == -1);
    assert(active_doc.getText().indexOf('OCEANIA') > 0);
    await visual_sleep(1000);

    test_task = {rbql_backend: "python", with_headers: true, rbql_query: "UPDATE set a.Region = a.Region.lower()"};
    rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    assert.equal('[]', JSON.stringify(rbql_result.warnings));
    active_doc = rbql_result.doc;
    let filename_after = active_doc.fileName;
    length_after_query = active_doc.getText().length;
    log_message(`Length before update query: ${length_before_query}`);
    log_message(`Length after update query: ${length_after_query}`);
    // Changing column to lowercase should not affect the doc length if we account for the '\r\n' line endings.
    assert((length_before_query == length_after_query - active_doc.lineCount + 1) || length_before_query == length_after_query);
    assert(active_doc.getText().indexOf('OCEANIA') == -1);
    assert(active_doc.getText().indexOf('oceania') > 0);

    await visual_sleep(1000);
    await vscode.commands.executeCommand('rainbow-csv.CopyBack');
    await visual_sleep(1000);
    active_doc = await vscode.workspace.openTextDocument(uri);
    let filename_after_copy_back = active_doc.fileName;
    // Make sure that the name stays the same as the original doc but the content has changed.
    assert.equal(filename_before, filename_after_copy_back);
    assert(active_doc.getText().indexOf('OCEANIA') == -1);
    assert(active_doc.getText().indexOf('oceania') > 0);
}


async function test_rbql_web(test_folder_uri) {
    let [uri, active_doc, editor] = [null, null, null];

    // Test comment prefix and js query with it.
    await test_comment_prefix_js(test_folder_uri);

    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'university_ranking.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    let test_task = {rbql_backend: "js", with_headers: true, rbql_query: "select top 20 a1, Math.ceil(parseFloat(a.total_score) * 100), a['university_name'], null, 'foo bar' order by a2"};
    let rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    assert.equal('["null values in output were replaced by empty strings"]', JSON.stringify(rbql_result.warnings));
    active_doc = rbql_result.doc;
    let length_after_query = active_doc.getText().length;
    log_message(`Length after first js query: ${length_after_query}`);
    assert.equal(846, length_after_query);

    test_task = {rbql_backend: "js", rbql_query: "select a2 * 10, a3, a3.length where NR > 1 order by a3.length limit 10"};
    rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    active_doc = rbql_result.doc;
    length_after_query = active_doc.getText().length;
    log_message(`Length after second js query: ${length_after_query}`);
    // 267 instead of 268 because no trailing '\n' at the end of file.
    assert.equal(267, length_after_query);

    // Test RBQL query error reporting.
    test_task = {rbql_backend: "js", rbql_query: "select nonexistent_function(a1)"};
    let state_report = await run_rbql_and_wait_report(test_task);
    assert.equal('query execution', state_report.error_type);
    assert.equal("At record 1, Details: nonexistent_function is not defined", state_report.error_msg);

    // Test with multiline records.
    log_message('Starting multiline records test');
    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'synthetic_rfc_newline_data.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);

    test_task = {rbql_backend: "js", rbql_query: "select '<<<<<', a3, a2, a1, '>>>>> NR: ' + NR", enable_rfc_newlines: true};
    rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    active_doc = rbql_result.doc;
    length_after_query = active_doc.getText().length;
    log_message(`Length after js multiline-record query: ${length_after_query}`);
    // 638 instead of 639 because no trailing '\n' at the end of file.
    assert.equal(638, length_after_query);
}


async function test_double_width_chars_alignment(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'double_width_chars.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    let length_original = active_doc.getText().length;
    log_message(`Original length: ${length_original}`);
    assert.equal(274, length_original);
    await visual_sleep(2000);

    await vscode.commands.executeCommand('rainbow-csv.Align');
    let length_aligned = active_doc.getText().length;
    log_message(`Aligned length: ${length_aligned}`);
    assert.equal(461, length_aligned);
    assert(length_aligned > length_original);
    let lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(lint_report.is_ok);
    await visual_sleep(2000);

    await vscode.commands.executeCommand('rainbow-csv.Shrink');
    let length_shrinked = active_doc.getText().length;
    log_message(`Shrinked length: ${length_shrinked}`);
    // This is to ensure that after original -> align -> shrink sequence we get back to original doc.
    assert.equal(length_original, length_shrinked);
    await visual_sleep(1000);

    // Now do virtual Alignment.
    await vscode.commands.executeCommand('rainbow-csv.VirtualAlign');
    await visual_sleep(2000);
    await vscode.commands.executeCommand('rainbow-csv.VirtualShrink');
    await visual_sleep(1000);
}

async function test_virtual_alignment(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'virtual_align_test.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1500);
    await vscode.commands.executeCommand('rainbow-csv.VirtualAlign');
    await visual_sleep(5000);
    await vscode.commands.executeCommand('rainbow-csv.VirtualShrink');
    await visual_sleep(5000);

    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'synthetic_rfc_newline_data.csv');
    active_doc = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1500);
    await vscode.commands.executeCommand('rainbow-csv.VirtualAlign');
    await visual_sleep(5000);
    await vscode.commands.executeCommand('rainbow-csv.VirtualShrink');
    await visual_sleep(1500);
}


async function test_column_tracking(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'column_tracking_test.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(2000);
    for (let i = 0; i < 14; i++) {
        await vscode.commands.executeCommand("cursorRight");
    }
    await visual_sleep(500);
    await vscode.commands.executeCommand('rainbow-csv.ToggleColumnTracking');
    await visual_sleep(2000);
    for (let i = 0; i < 50; i++) {
        await vscode.commands.executeCommand("cursorDown");
        await sleep(10);
    }
    await visual_sleep(2000);
}


async function test_alternate_row_background(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'alternate_row_background_test.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
    await vscode.commands.executeCommand('rainbow-csv.ToggleRowBackground');
    await visual_sleep(2000);
    for (let i = 0; i < 50; i++) {
        await vscode.commands.executeCommand("cursorDown");
        await sleep(10);
    }
    await visual_sleep(6000);
}


async function test_align_shrink_lint(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'university_ranking.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    let length_original = active_doc.getText().length;
    log_message(`Original length: ${length_original}`);
    assert.equal(12538, length_original);
    await visual_sleep(1000);

    await vscode.commands.executeCommand('rainbow-csv.VirtualAlign');
    await visual_sleep(1000);
    await vscode.commands.executeCommand('rainbow-csv.VirtualShrink');
    await visual_sleep(1000);

    await vscode.commands.executeCommand('rainbow-csv.Align');
    let length_aligned = active_doc.getText().length;
    log_message(`Aligned length: ${length_aligned}`);
    assert.equal(25896, length_aligned);
    assert(length_aligned > length_original);
    let lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(lint_report.is_ok);
    await visual_sleep(2000);

    await vscode.commands.executeCommand('rainbow-csv.Shrink');
    let length_shrinked = active_doc.getText().length;
    log_message(`Shrinked length: ${length_shrinked}`);
    // This is to ensure that after original -> align -> shrink sequence we get back to original doc.
    assert.equal(length_original, length_shrinked);
    await visual_sleep(500);

    let text_with_comma = 'foobar,';
    await vscode.commands.executeCommand('default:type', { text: text_with_comma });
    lint_report = await vscode.commands.executeCommand('rainbow-csv.CSVLint');
    assert(lint_report.fields_info.size > 1);
    await visual_sleep(500);

    for (let i = 0; i < text_with_comma.length; i++) {
        await vscode.commands.executeCommand("deleteLeft");
    }
    await visual_sleep(500);
}


async function test_go_to_column(test_folder_uri) {
    // Test GoToColumn command with a standard CSV file
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'countries.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);

    // Move cursor to line 5 (Bangladesh), column 0
    await SetCursorToTheTopAtStartWorkaround();
    for (let i = 0; i < 4; i++) {
        await vscode.commands.executeCommand("cursorDown");
    }
    await visual_sleep(500);

    // Test navigation to column 3 (Population column, 1-based index)
    let initial_position = editor.selection.active;
    log_message(`Initial cursor position: line ${initial_position.line}, char ${initial_position.character}`);
    
    await vscode.commands.executeCommand('rainbow-csv.GoToColumn', {target_column: 3});
    await visual_sleep(500);
    
    let position_after_goto = editor.selection.active;
    log_message(`Position after GoToColumn(3): line ${position_after_goto.line}, char ${position_after_goto.character}`);
    
    // Verify cursor moved to the start of column 3 (Population)
    // Column 3 starts after "Country,Region," which is at different positions depending on the row
    assert.equal(position_after_goto.line, initial_position.line); // Should stay on the same line
    assert(position_after_goto.character > 0); // Should have moved from start of line
    
    // Test navigation to column 1 (first column)
    await vscode.commands.executeCommand('rainbow-csv.GoToColumn', {target_column: 1});
    await visual_sleep(500);
    
    let position_after_col1 = editor.selection.active;
    log_message(`Position after GoToColumn(1): line ${position_after_col1.line}, char ${position_after_col1.character}`);
    assert.equal(position_after_col1.character, 0); // First column starts at position 0
    
    // Test navigation to column 5 (last column - GDP per capita)
    await vscode.commands.executeCommand('rainbow-csv.GoToColumn', {target_column: 5});
    await visual_sleep(500);
    
    let position_after_col5 = editor.selection.active;
    log_message(`Position after GoToColumn(5): line ${position_after_col5.line}, char ${position_after_col5.character}`);
    assert(position_after_col5.character > position_after_goto.character); // Column 5 should be after column 3
    
    log_message('test_go_to_column passed');
}


async function test_column_edit(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'movies.txt');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    let length_original = active_doc.getText().length;
    assert.equal(9986, length_original);
    await SetCursorToTheTopAtStartWorkaround();
    for (let i = 0; i < 10; i++) {
        await vscode.commands.executeCommand("cursorRight");
    }
    await visual_sleep(1000);
    await vscode.commands.executeCommand("rainbow-csv.ColumnEditAfter");
    await visual_sleep(1000);
    let text_with_comma = 'foobar,';
    await vscode.commands.executeCommand('default:type', { text: text_with_comma });
    let length_after_column_edit = active_doc.getText().length;
    assert.equal(length_original + active_doc.lineCount * text_with_comma.length, length_after_column_edit);
    await visual_sleep(1000);
    for (let i = 0; i < text_with_comma.length; i++) {
        await vscode.commands.executeCommand("deleteLeft");
    }
    await visual_sleep(1000);
    let length_after_delete = active_doc.getText().length;
    // Ensure that after multicursor deletion of the added `text_with_comma` text we get back to the original doc.
    assert.equal(length_original, length_after_delete);
}


async function test_no_autodetection(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'lorem_ipsum.txt');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    log_message(`languageId for lorem_ipsum.txt: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'plaintext');
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);

    uri = vscode.Uri.joinPath(test_folder_uri, 'suite', 'index.js');
    active_doc = await vscode.workspace.openTextDocument(uri);
    log_message(`languageId for index.js: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'javascript');
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);

    uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'lorem_ipsum');
    active_doc = await vscode.workspace.openTextDocument(uri);
    log_message(`languageId for lorem_ipsum: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'plaintext');
    editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(1000);
}


async function test_markdown_copy(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'countries.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(2000);
    log_message('Testing Markdown Copy');
    await vscode.commands.executeCommand('rainbow-csv.MarkdownCopy');
    await visual_sleep(500);
    let export_text = await vscode.env.clipboard.readText();
    let export_lines = export_text.split('\n');
    assert.equal(export_lines.length, 226 + /*header separator*/1);
    assert.equal(export_lines[0], "| Country                          | Region               | Population | Area square miles | GDP per capita |");
    assert.equal(export_lines[1], "| -------------------------------- | -------------------- | ---------- | ----------------- | -------------- |");
    assert.equal(export_lines[3], "| Albania                          | EASTERN EUROPE       | 3581655    | 28748             | 4500           |");
    log_message('Finished Markdown Copy Test');
}


async function test_excel_copy(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'countries.csv');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    await visual_sleep(2000);
    log_message('Testing Excel Copy');
    await vscode.commands.executeCommand('rainbow-csv.ExcelCopy');
    await visual_sleep(500);
    let export_text = await vscode.env.clipboard.readText();
    let export_lines = export_text.split('\n');
    assert.equal(export_lines.length, 226);
    // I guess testing just one "random" line is good enough.
    assert.equal(export_lines[2], "Albania\tEASTERN EUROPE\t3581655\t28748\t4500");
    log_message('Finished Excel Copy Test');
}


async function test_dynamic_csv(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'movies_multichar_separator.txt');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    log_message(`languageId for movies_multichar_separator.txt: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'plaintext');
    let editor = await vscode.window.showTextDocument(active_doc);
    await SetCursorToTheTopAtStartWorkaround();
    await visual_sleep(1000);
    for (let i = 0; i < 6; i++) {
        await vscode.commands.executeCommand("cursorRight");
    }
    for (let i = 0; i < 3; i++) {
        await vscode.commands.executeCommand("cursorRightSelect");
    }
    await visual_sleep(1000);
    let dialect_test_task = {'integration_test': true};
    await run_dialect_and_wait(active_doc, 'dynamic csv', dialect_test_task);
    log_message(`languageId for small_movies.pipe after RainbowSeparator: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'dynamic csv');
    await vscode.commands.executeCommand('rainbow-csv.RainbowSeparatorOff');
    await visual_sleep(2000);
    log_message(`languageId for small_movies.pipe after RainbowSeparatorOff: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'plaintext');
    await visual_sleep(1000);

    await run_dialect_and_wait(active_doc, 'dynamic csv', dialect_test_task);

    // Scroll around to test.
    await vscode.commands.executeCommand("scrollPageDown");
    await visual_sleep(500);
    await vscode.commands.executeCommand("scrollPageUp");
    await visual_sleep(500);

    let length_original = active_doc.getText().length;
    await vscode.commands.executeCommand('rainbow-csv.Align');
    let length_aligned = active_doc.getText().length;
    assert.equal(length_original + 8513, length_aligned); // 8513 was calculated as the difference in file sizes reported by wc -c.
    await visual_sleep(1000);
    await vscode.commands.executeCommand('rainbow-csv.Shrink');
    await visual_sleep(1000);
    let length_shrinked = active_doc.getText().length;
    assert.equal(length_original, length_shrinked);

    // Now we need to undo the commands to run RBQL.
    await vscode.commands.executeCommand('undo'); // Undo Shrink.
    await visual_sleep(500);
    await vscode.commands.executeCommand('undo'); // Undo Align.
    await visual_sleep(500);

    let test_task = {rbql_backend: "js", rbql_query: "select a1, a4 % 100, a5 order by a1 limit 20"};
    let rbql_result = await run_rbql_and_wait_result(test_task, active_doc.uri);
    active_doc = rbql_result.doc;
    let length_after_query = active_doc.getText().length;
    log_message(`Length after js query: ${length_after_query}`);
    await visual_sleep(1000);
    let expected_num_lines = 742;
    if (!is_web_ext) {
        expected_num_lines += 1; // Standard non-web CSV writer adds a newline at the end.
    }
    assert.equal(expected_num_lines, length_after_query);

    await vscode.commands.executeCommand('rainbow-csv.VirtualAlign');
    await visual_sleep(2000);
    await vscode.commands.executeCommand('rainbow-csv.VirtualShrink');
    await visual_sleep(1000);

}

async function test_preview_from_palette(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'books_huge.txt');
    let source = await vscode.workspace.openTextDocument(uri);
    // test_huge_file edits the buffer. Preview samples the file on disk.
    let contents = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
    for (let [command, mode] of [['SampleHead', 'head'], ['SampleTail', 'tail']]) {
        await vscode.window.showTextDocument(source);
        // The Command Palette does not provide the URI passed by the Explorer.
        await vscode.commands.executeCommand('rainbow-csv.' + command);
        let deadline = Date.now() + 10000;
        let preview = null;
        while (Date.now() < deadline) {
            let editor = vscode.window.activeTextEditor;
            if (editor && editor.document.fileName.endsWith('.rb_csv_preview.' + mode + '.books_huge.txt')) {
                preview = editor.document.getText();
                break;
            }
            await sleep(50);
        }
        assert(preview && preview.length < contents.length, 'Expected a partial ' + mode + ' preview');
        if (mode == 'head')
            assert(contents.startsWith(preview));
        else
            assert(contents.endsWith(preview));
    }
}


async function test_huge_file(test_folder_uri) {
    // Test huge file close to VSCode syntax highlighting limit (20MB Or 300K lines).
    // Do some basic navigation commands and some basic editing to ensure that performance is OK.
    let start_time = performance.now();
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'books_huge.txt');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    assert.equal(active_doc.languageId, 'csv');
    await vscode.commands.executeCommand("cursorBottom");
    await sleep(500);
    await vscode.commands.executeCommand("cursorTop");
    await sleep(500);
    for (let i = 0; i < 100; i++) {
        await vscode.commands.executeCommand("scrollPageDown");
        await sleep(10);
    }
    for (let i = 0; i < 10; i++) {
        // Delete some lines.
        await vscode.commands.executeCommand("editor.action.deleteLines");
        await sleep(10);
    }
    await sleep(500);
    await vscode.commands.executeCommand("cursorTop");
    await sleep(500);
    let end_time = performance.now();
    let total_sleep_time = 500 * 4 - 10 * 100 - 10 * 10;
    let total_adjusted_latency = (end_time - start_time) - total_sleep_time;
    log_message(`total adjusted latency: ${total_adjusted_latency}`);
    assert(total_adjusted_latency < 20000);
}

async function test_autodetection(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'university_ranking_semicolon.txt');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    let editor = await vscode.window.showTextDocument(active_doc);
    log_message(`languageId for university_ranking_semicolon.txt: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'csv (semicolon)');
    await visual_sleep(1000);
}


async function test_manual_enable_disable(test_folder_uri) {
    let uri = vscode.Uri.joinPath(test_folder_uri, 'csv_files', 'small_movies.pipe');
    let active_doc = await vscode.workspace.openTextDocument(uri);
    log_message(`languageId for small_movies.pipe: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'plaintext');
    let editor = await vscode.window.showTextDocument(active_doc);
    await SetCursorToTheTopAtStartWorkaround();
    await visual_sleep(1000);
    for (let i = 0; i < 6; i++) {
        await vscode.commands.executeCommand("cursorRight");
    }
    await vscode.commands.executeCommand("cursorRightSelect");
    await visual_sleep(1000);
    let dialect_test_task = {'integration_test': true};
    await run_dialect_and_wait(active_doc, 'dynamic csv', dialect_test_task);
    log_message(`languageId for small_movies.pipe after RainbowSeparator: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'dynamic csv');
    await vscode.commands.executeCommand('rainbow-csv.RainbowSeparatorOff');
    await visual_sleep(2000);
    log_message(`languageId for small_movies.pipe after RainbowSeparatorOff: ${active_doc.languageId}`);
    assert.equal(active_doc.languageId, 'plaintext');
    await visual_sleep(1000);
}


function test_range_position_contains_equivalence() {
    // Ensure equivalence of test double and native classes "contains" logic.
    let [vscode_range, vscode_position, test_double_range, test_double_position] = [null, null, null, null];

    // Simple test.
    vscode_range = new vscode.Range(1, 0, 1, 10);
    vscode_position = new vscode.Position(1, 4);
    test_double_range = new unit_tests.VscodeRangeTestDouble(1, 0, 1, 10);
    test_double_position = new unit_tests.VscodePositionTestDouble(1, 4);
    assert(vscode_range.contains(vscode_position));
    assert(test_double_range.contains(test_double_position));

    // Simple not contains test - different line.
    vscode_range = new vscode.Range(1, 0, 1, 10);
    vscode_position = new vscode.Position(2, 4);
    test_double_range = new unit_tests.VscodeRangeTestDouble(1, 0, 1, 10);
    test_double_position = new unit_tests.VscodePositionTestDouble(2, 4);
    assert(!vscode_range.contains(vscode_position));
    assert(!test_double_range.contains(test_double_position));

    // Simple not contains test - after last character.
    vscode_range = new vscode.Range(3, 5, 3, 10);
    vscode_position = new vscode.Position(3, 11);
    test_double_range = new unit_tests.VscodeRangeTestDouble(3, 5, 3, 10);
    test_double_position = new unit_tests.VscodePositionTestDouble(3, 11);
    assert(!vscode_range.contains(vscode_position));
    assert(!test_double_range.contains(test_double_position));

    // Contains test - last character.
    vscode_range = new vscode.Range(3, 5, 3, 10);
    vscode_position = new vscode.Position(3, 10);
    test_double_range = new unit_tests.VscodeRangeTestDouble(3, 5, 3, 10);
    test_double_position = new unit_tests.VscodePositionTestDouble(3, 10);
    assert(vscode_range.contains(vscode_position));
    assert(test_double_range.contains(test_double_position));

    // Contains test - first character.
    vscode_range = new vscode.Range(3, 5, 3, 10);
    vscode_position = new vscode.Position(3, 5);
    test_double_range = new unit_tests.VscodeRangeTestDouble(3, 5, 3, 10);
    test_double_position = new unit_tests.VscodePositionTestDouble(3, 5);
    assert(vscode_range.contains(vscode_position));
    assert(test_double_range.contains(test_double_position));

    // Not contains test - line before.
    vscode_range = new vscode.Range(3, 5, 3, 10);
    vscode_position = new vscode.Position(2, 5);
    test_double_range = new unit_tests.VscodeRangeTestDouble(3, 5, 3, 10);
    test_double_position = new unit_tests.VscodePositionTestDouble(2, 5);
    assert(!vscode_range.contains(vscode_position));
    assert(!test_double_range.contains(test_double_position));

    // Contains test - multiline range, but character is off - still contains.
    vscode_range = new vscode.Range(3, 5, 10, 4);
    vscode_position = new vscode.Position(3, 100);
    test_double_range = new unit_tests.VscodeRangeTestDouble(3, 5, 10, 4);
    test_double_position = new unit_tests.VscodePositionTestDouble(3, 100);
    assert(vscode_range.contains(vscode_position));
    assert(test_double_range.contains(test_double_position));
}


function test_autodetect_dialect_frequency_based() {
    let [doc_lines, active_doc, candidate_separators, max_num_chars_to_test, dialect_info] = [null, null, null, null, null];

    // Basic test.
    doc_lines = ['a1;a2', 'b1;b2', '#comment', 'c1;c2', 'd1;d2'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = [',', ';'];
    max_num_chars_to_test = 10000;
    dialect_info = extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, max_num_chars_to_test);
    assert.deepEqual(['csv (semicolon)', ';', 'quoted'], dialect_info);

    // Empty doc - should return csv since this is the default (presumably doc has .csv extension in order to call this function).
    doc_lines = [];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = ['|', ' ', '\t', ',', ';'];
    max_num_chars_to_test = 10000;
    dialect_info = extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, max_num_chars_to_test);
    assert.deepEqual(['csv', ',', 'quoted'], dialect_info);

    // Test max_num_chars_to_test effect on autodetection result.
    doc_lines = ['a|b|c|d,f|g|h|d', 'a,b', 'c,d', 'e,f', 'g,h', 'k,l', 'm,n', 'o,p'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = ['|', ',', ';'];
    assert.deepEqual(['csv (pipe)', '|', 'simple'], extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, /*max_num_chars_to_test=*/10));
    assert.deepEqual(['csv', ',', 'quoted'], extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, /*max_num_chars_to_test=*/10000));

    // Dynamic csv test.
    doc_lines = ['a$b', 'c$d', 'e$f', 'g,h', 'k,l'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = ['$', ',', ';'];
    assert.deepEqual(['dynamic csv', '$', 'simple'], extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, /*max_num_chars_to_test=*/10000));

    // Skipping frequent dot and whitespace because they are in blocklist.
    doc_lines = ['a;  b...', 'c ;d...', 'e   ;f...', 'g  ; h...', 'k  l...'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = [' ', '.', ';'];
    assert.deepEqual(['csv (semicolon)', ';', 'quoted'], extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, /*max_num_chars_to_test=*/10000));

    // Using default comma separator because the user configured ones have zero frequency. Not sure if this is the right behavior in this case though.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = [';', '\t'];
    assert.deepEqual(['csv', ',', 'quoted'], extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, /*max_num_chars_to_test=*/10000));

    // Empty configured separators list.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines);
    candidate_separators = [];
    assert.deepEqual(['csv', ',', 'quoted'], extension.autodetect_dialect_frequency_based(active_doc, candidate_separators, /*max_num_chars_to_test=*/10000));
}


async function test_try_autoenable_rainbow_csv() {
    let [config, extension_context, doc_lines, active_doc] = [null, null, null, null];

    // Simple test. `other_fake.txt` in stop list doesn't prevent autodetection. Trailing space is not detected because the config option is set to 'false'.
    doc_lines = ['a|b', 'c|d  ', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(['other_fake.txt'])};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('csv (pipe)', active_doc.languageId);
    assert.deepEqual([['fake.txt.csv (pipe)', {is_ok: true, first_trailing_space_line: null}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([['fake.txt', 'plaintext']], Array.from(extension_context.original_language_ids.entries()));

    // Simple test. No autodetection.
    doc_lines = ['a|b', 'c|d', 'e|f', 'g,h'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test that the autodetection doesn't happen if enable_separator_autodetection is false.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', false], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test `TAB` to -> '\t' conversion.
    doc_lines = ['a\tb', 'c\td', 'e\tf'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', false], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test stoplist.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(['fake.txt']), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // No filename - no autodetection.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, '', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Emulating a virtual .git file - no autodetection.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.git', 'plaintext', 'git');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Non-plaintext language id - no autodetection.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'foobar');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('foobar', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Non-plaintext language id but filename has .csv extension - autodetection.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.csv', 'csv');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('csv (pipe)', active_doc.languageId);
    assert.deepEqual([['fake.csv.csv (pipe)', {is_ok: true, first_trailing_space_line: null}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    // We don't save `csv` and other rainbow dialects into original_language_ids.
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test quoted_rfc policy autodetection for `,` and `;` separators.
    doc_lines = ['a,b', 'c,"d', 'a""sd""f', 'ef"', 'g,h', 'i,j'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('dynamic csv', active_doc.languageId);
    assert.deepEqual([['fake.txt.dynamic csv', {is_ok: true, first_trailing_space_line: null}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([['fake.txt', {delim: ',', policy: 'quoted_rfc'}]], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([['fake.txt', 'plaintext']], Array.from(extension_context.original_language_ids.entries()));

    // Test that quoted_rfc policy doesn't extend for other separators e.g. pipe `|`.
    doc_lines = ['a|b', 'c|"d', 'a""sd""f', 'ef"', 'g|h', 'i|j'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test trailing spaces detection.
    doc_lines = ['a|b', 'c  |d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(['other_fake.txt']), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', true], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('csv (pipe)', active_doc.languageId);
    assert.deepEqual([['fake.txt.csv (pipe)', {is_ok: true, first_trailing_space_line: 1}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([['fake.txt', 'plaintext']], Array.from(extension_context.original_language_ids.entries()));

    // Test too few lines for autodetection.
    doc_lines = ['a|b', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '#'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 4]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test autodetection with default comment prefix.
    doc_lines = ['a|b', '#comment', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('csv (pipe)', active_doc.languageId);
    assert.deepEqual([['fake.txt.csv (pipe)', {is_ok: true, first_trailing_space_line: null}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([['fake.txt', 'plaintext']], Array.from(extension_context.original_language_ids.entries()));

    // Test autodetection with custom comment prefix
    doc_lines = ['a|b', '$$comment', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '$$'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('csv (pipe)', active_doc.languageId);
    assert.deepEqual([['fake.txt.csv (pipe)', {is_ok: true, first_trailing_space_line: null}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([['fake.txt', 'plaintext']], Array.from(extension_context.original_language_ids.entries()));

    // Test no autodetection with default comment prefix.
    doc_lines = ['a|b', '$$comment', 'c|d', 'e|f'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test second candidate (TAB) more popular than the first (comma).
    doc_lines = ['a,b\tc\td', 'a,b\tc\td', 'a,b\tc\td', 'a,b\tc\td'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set(), comment_prefix: '$$'};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', 'TAB']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('tsv', active_doc.languageId);
    assert.deepEqual([['fake.txt.tsv', {is_ok: true, first_trailing_space_line: null}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([['fake.txt', 'plaintext']], Array.from(extension_context.original_language_ids.entries()));

    // Test inconsistent num of fields.
    doc_lines = ['a|b', 'c|d', 'e|f', 'e|f|g'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test defective line (quoting error).
    doc_lines = ['a,b', 'c,d', 'e,"fsdf""', 'g,h'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', ';', '\t', '|']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test switch to frequency based autodetection.
    doc_lines = ['a,b,c', 'a,b,c', 'a,b,c', 'a,b\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\tc'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.csv', 'csv');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', 'TAB']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('tsv', active_doc.languageId);
    // In case of frequency based autodetection we will have lint results cache empty - this is probably fine because we will recalculate it later after enabling rainbow features for the file.
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test that autodetected language matches the original language id.
    doc_lines = ['a,b,c', 'a,b,c', 'a,b ,c', '#comment'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.csv', 'csv');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', 'TAB']], ['csv_lint_detect_trailing_spaces', true], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('csv', active_doc.languageId);
    assert.deepEqual([['fake.csv.csv', {is_ok: true, first_trailing_space_line: 2}]], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    // Original language id should not be set since it matches the autodetected language
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test that autodetection_min_line_count also applies to the record count, not just source lines - do not count comment lines.
    doc_lines = ['Device ids, use with caution!', '#a20', '#a50', '#a30'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', 'TAB']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));

    // Test that autodetection_min_line_count also applies to the record count, not just source lines - count multiline record once.
    doc_lines = ['hello,"world', 'asd,fasf', '', 'sadf', 'fasdf"'];
    active_doc = new unit_tests.VscodeDocumentTestDouble(doc_lines, 'fake.txt', 'plaintext');
    extension_context = {lint_results: new Map(), dynamic_document_dialects: new Map(), original_language_ids: new Map(), autodetection_stoplist: new Set()};
    config = new Map([['enable_separator_autodetection', true], ['autodetect_separators', [',', 'TAB']], ['csv_lint_detect_trailing_spaces', false], ['autodetection_min_line_count', 3]]);
    await extension.try_autodetect_and_set_rainbow_filetype(unit_tests.vscode_test_double, config, extension_context, active_doc);
    assert.equal('plaintext', active_doc.languageId);
    assert.deepEqual([], Array.from(extension_context.lint_results.entries()));
    assert.deepEqual([], Array.from(extension_context.dynamic_document_dialects.entries()));
    assert.deepEqual([], Array.from(extension_context.original_language_ids.entries()));
}


async function run() {
    try {
        log_message('Starting tests');

        assert.equal(-1, [1, 2, 3].indexOf(0));

        let use_script_based_root = false; // This is a workaround for running unit tests from inside VSCode UI instead of command line, but we probably don't need this since we are passing the workspace file explicitly.
        let workspace_folder_uri = null;
        if (!is_web_ext && use_script_based_root) {
            workspace_folder_uri = vscode.Uri.file('file:/' + __dirname);
        } else {
            assert(vscode.workspace.workspaceFolders);
            assert.equal(1, vscode.workspace.workspaceFolders.length);
            workspace_folder_uri = vscode.workspace.workspaceFolders[0].uri;
        }
        let test_folder_uri = workspace_folder_uri; // FIXME check if need to adjust for web test, but better start web version in the test directory (last arg in cmd) instead of the cwd.

        test_range_position_contains_equivalence();

        unit_tests.test_all();

        test_autodetect_dialect_frequency_based();

        await test_try_autoenable_rainbow_csv();

        await test_no_autodetection(test_folder_uri);
        if (!is_web_ext) {
            // Ensure that opening non-csv files doesn't cause rainbow csv to import relatively heavy lazy-loaded code.
            // There is no point to check this in web since all of the files are bundled into a single script anyway.
            let state_report = await vscode.commands.executeCommand('rainbow-csv.InternalTest', {check_initialization_state: true});
            assert(state_report.initialized);
            assert(!state_report.lazy_loaded);
        }

        await test_autodetection(test_folder_uri);
        await test_manual_enable_disable(test_folder_uri);

        await test_go_to_column(test_folder_uri);

        await test_markdown_copy(test_folder_uri);
        await test_excel_copy(test_folder_uri);

        await test_huge_file(test_folder_uri);
        if (!is_web_ext)
            await test_preview_from_palette(test_folder_uri);

        await test_dynamic_csv(test_folder_uri);

        if (is_web_ext) {
            await test_rbql_web(test_folder_uri);
        } else {
            await test_rbql_node(test_folder_uri);
        }

        if (!is_web_ext) {
            // Sanity check that after using advanced functionality such as RBQL, the non-basic code is lazy loaded.
            let state_report = await vscode.commands.executeCommand('rainbow-csv.InternalTest', {check_initialization_state: true});
            assert(state_report.initialized);
            assert(state_report.lazy_loaded);
        }

        await test_virtual_alignment(test_folder_uri);
        await test_column_tracking(test_folder_uri);
        await test_alternate_row_background(test_folder_uri);
        await test_align_shrink_lint(test_folder_uri);
        await test_double_width_chars_alignment(test_folder_uri);
        await test_column_edit(test_folder_uri);

        log_message('Finishing tests');
    } catch (e) {
        log_message('Error: tests have failed. Exception:');
        log_message(String(e));
        log_message(String(e.stack));
        throw e;
    }
}

exports.run = run;
